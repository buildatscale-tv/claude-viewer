// Reads the Claude Code session history where it sits, through /api/cc.
// Nothing here writes to ~/.claude.
//
// A session is JSON Lines and the largest on this machine is 76.7 MB, so the
// same shape exportData.ts uses for conversations.json applies: the server
// scans the file once and hands back a line index, and after that a window of
// lines is pulled with a single Range request over the byte span it covers.
// Fetching a line at a time would be tens of thousands of requests.
//
// Two rules run through the whole file. An unfamiliar record type or block
// type is passed through, never thrown on, because Claude Code adds both
// between releases. A partial final line is skipped in silence, because it
// means the session is being written right now, not that it is damaged.

import { formatBytes } from './format'
import { cacheGet, cacheSet, codeCacheKey } from './idb'
import type {
  AssistantRecord,
  AttachmentRecord,
  Catalog,
  ClassifiedRecord,
  CodeBlock,
  CodeManifest,
  CodeRecord,
  CodeSearchDone,
  CodeSearchEvent,
  CodeSearchHit,
  CodeSearchProgress,
  CodeSession,
  CodeSubagent,
  CodeUsage,
  KnownRecordType,
  ProgressRecord,
  PromptRecord,
  SubagentList,
  SystemRecord,
  TypedBlock,
  UserRecord,
} from './codeTypes'
import { KNOWN_RECORD_TYPES } from './codeTypes'

const decoder = new TextDecoder()

const segment = (value: string) => encodeURIComponent(value)

export const CATALOG_URL = '/api/cc/catalog'
export const HISTORY_URL = '/api/cc/history'

export const sessionUrl = (dir: string, id: string) =>
  `/api/cc/session/${segment(dir)}/${segment(id)}.jsonl`

export const linesUrl = (dir: string, id: string) => `/api/cc/lines/${segment(dir)}/${segment(id)}`

/**
 * The file name of an overflowed tool result, reduced to its last segment.
 *
 * The name arrives inside a record, so it is data, and the record carries it
 * as an absolute path on this machine. Only the last segment is ever allowed
 * near a URL. Anything that is not a plain `.txt` file name gives back an
 * empty string, so a bad name never becomes a request the server has to
 * defend against. Names in the archive are mostly `toolu_<id>.txt`, but a
 * short opaque id and an mcp tool name both appear, so the test is a shape
 * test rather than a prefix test.
 */
export function toolResultName(value: string): string {
  const last = (value.split(/[\\/]/).pop() ?? '').trim()
  return /^[A-Za-z0-9._-]{1,200}\.txt$/.test(last) && !last.startsWith('..') ? last : ''
}

/** `name` is a file name, not a tool id. Build it with `toolResultName`. */
export const toolResultUrl = (dir: string, id: string, name: string) =>
  `/api/cc/tool-result/${segment(dir)}/${segment(id)}/${segment(toolResultName(name))}`

/**
 * The file stem of a subagent transcript, reduced to its last segment and
 * tested for shape. Same reasoning as `toolResultName`: the name is derived
 * from a field inside a record, so it is data, and only a name matching the
 * server's allowlist ever reaches a URL. The `.jsonl` suffix is accepted and
 * dropped, because the list endpoint gives a stem and the record gives an id.
 */
export function subagentName(value: string): string {
  const last = (value.split(/[\\/]/).pop() ?? '').trim().replace(/\.jsonl$/, '')
  return /^agent-[A-Za-z0-9._-]{1,64}$/.test(last) && !last.includes('..') ? last : ''
}

/** The transcript stem for an `agentId`, which is stored without the prefix. */
export const subagentNameOf = (agentId: string) => subagentName(`agent-${agentId}`)

export const subagentsUrl = (dir: string, id: string) =>
  `/api/cc/subagents/${segment(dir)}/${segment(id)}`

export const subagentUrl = (dir: string, id: string, name: string) =>
  `/api/cc/subagent/${segment(dir)}/${segment(id)}/${segment(subagentName(name))}.jsonl`

export const sublinesUrl = (dir: string, id: string, name: string) =>
  `/api/cc/sublines/${segment(dir)}/${segment(id)}/${segment(subagentName(name))}`

// Fetching

async function readError(response: Response, what: string): Promise<Error> {
  try {
    const body = (await response.json()) as { error?: string }
    if (body?.error) return new Error(body.error)
  } catch {
    // A non JSON body only means the status has to speak for itself.
  }
  return new Error(`${what} request failed with ${response.status}`)
}

/**
 * A cheap digest of the catalog response, used only to decide whether the
 * cached copy is stale. crypto.subtle would be stronger and is asynchronous
 * and needs a secure context, neither of which is worth it for a comparison
 * against a copy this same code wrote. Two FNV-1a passes with different
 * offsets, plus the length, so a single field edit always shows.
 */
export function digestOf(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x85ebca6b)
  }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}:${text.length}`
}

type CachedCatalog = { digest: string; catalog: Catalog }

const CATALOG_CACHE_KEY = codeCacheKey('catalog')

/**
 * The catalog for every project and session. The cached copy is handed to
 * `onCached` first, so the list paints before the server has answered, and the
 * returned promise carries the fresh one. The cache is rewritten only when the
 * digest moves, so an unchanged catalog costs no IndexedDB write.
 */
export async function fetchCatalog(
  onCached?: (catalog: Catalog) => void,
  signal?: AbortSignal,
): Promise<Catalog> {
  const cached = onCached ? await cacheGet<CachedCatalog>(CATALOG_CACHE_KEY) : undefined
  if (cached?.catalog && !signal?.aborted) onCached?.(cached.catalog)

  const response = await fetch(CATALOG_URL, { signal })
  if (!response.ok) throw await readError(response, 'catalog')

  const text = await response.text()
  const catalog = JSON.parse(text) as Catalog
  const digest = digestOf(text)
  if (cached?.digest !== digest) await cacheSet(CATALOG_CACHE_KEY, { digest, catalog })
  return catalog
}

/** Points the server at another .claude folder and keeps the choice. */
export async function setClaudeRoot(folder: string): Promise<CodeManifest> {
  const response = await fetch('/api/cc-dir', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: folder }),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body?.error ?? `the server answered ${response.status}`)
  return body as CodeManifest
}

/**
 * The overflowed text of one tool result, loaded only when its block opens.
 * `name` is the file name from `persistedOutputOf`, not a tool id.
 */
export async function fetchToolResult(
  dir: string,
  id: string,
  name: string,
  signal?: AbortSignal,
): Promise<string> {
  const file = toolResultName(name)
  // Fail here rather than sending a request that can only be refused.
  if (!file) throw new Error(`"${name}" is not a tool result file name`)
  const response = await fetch(toolResultUrl(dir, id, file), { signal })
  if (!response.ok) throw await readError(response, 'tool result')
  return response.text()
}

/**
 * Every subagent transcript beside one session. Loaded on demand, never with
 * the session, because most sessions have none and the transcripts add 211 MB
 * across the archive.
 */
export async function fetchSubagents(
  dir: string,
  id: string,
  signal?: AbortSignal,
): Promise<CodeSubagent[]> {
  const response = await fetch(subagentsUrl(dir, id), { signal })
  if (response.status === 404) return []
  if (!response.ok) throw await readError(response, 'subagents')
  const body = (await response.json()) as SubagentList
  return Array.isArray(body?.agents) ? body.agents : []
}

/**
 * The prompt history. It is one JSON object per line and holds no session id,
 * so a row can only lead back to a session through a search.
 */
export async function fetchPromptHistory(signal?: AbortSignal): Promise<PromptRecord[]> {
  const response = await fetch(HISTORY_URL, { signal })
  if (response.status === 404) return []
  if (!response.ok) throw await readError(response, 'history')

  const prompts: PromptRecord[] = []
  for (const line of (await response.text()).split('\n')) {
    if (!line.trim()) continue
    try {
      prompts.push(JSON.parse(line) as PromptRecord)
    } catch {
      // A partial final line means the file is being appended to. Skip it.
    }
  }
  return prompts
}

// Classifying

const KNOWN_TYPES: ReadonlySet<string> = new Set(KNOWN_RECORD_TYPES)

/** Parses one line. Returns null for a blank or partial line, never throws. */
export function parseRecord(line: string): CodeRecord | null {
  if (!line.trim()) return null
  try {
    const value = JSON.parse(line) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const record = value as CodeRecord
    // A record with no type still parses. Name it so the passthrough case can
    // report it rather than letting `undefined` reach a switch.
    if (typeof record.type !== 'string') return { ...record, type: '' }
    return record
  } catch {
    return null
  }
}

/**
 * Narrows a record onto `kind`. Total: every input lands somewhere.
 *
 * The casts are the discriminant the case already proved. `CodeRecord.type` is
 * an open string, because a record written by a newer Claude Code has to
 * parse, so the compiler cannot narrow the record from the case alone.
 */
export function classifyRecord(record: CodeRecord): ClassifiedRecord {
  switch (record.type) {
    case 'user':
      return { kind: 'user', record: record as UserRecord }
    case 'assistant':
      return { kind: 'assistant', record: record as AssistantRecord }
    case 'progress':
      return { kind: 'progress', record: record as ProgressRecord }
    case 'system':
      return { kind: 'system', subtype: record.subtype ?? '', record: record as SystemRecord }
    case 'attachment':
      return {
        kind: 'attachment',
        attachmentType: record.attachment?.type ?? '',
        record: record as AttachmentRecord,
      }
    case 'ai-title':
      return { kind: 'title', source: 'ai-title', title: (record.aiTitle ?? '').trim(), record }
    case 'summary':
      return { kind: 'title', source: 'summary', title: (record.summary ?? '').trim(), record }
    default:
      return KNOWN_TYPES.has(record.type)
        ? { kind: 'meta', type: record.type as KnownRecordType, record }
        : { kind: 'unknown', type: record.type, record }
  }
}

/** Narrows one content block. An unfamiliar type keeps its raw JSON. */
export function classifyBlock(block: CodeBlock): TypedBlock {
  switch (block.type) {
    case 'text':
      return { kind: 'text', text: block.text ?? '', raw: block }
    case 'thinking':
      return {
        kind: 'thinking',
        thinking: block.thinking ?? '',
        signature: block.signature ?? '',
        raw: block,
      }
    case 'tool_use':
      return {
        kind: 'tool_use',
        id: block.id ?? '',
        name: block.name ?? '',
        input: block.input,
        raw: block,
      }
    case 'tool_result':
      return {
        kind: 'tool_result',
        toolUseId: block.tool_use_id ?? '',
        isError: block.is_error === true,
        content: block.content,
        raw: block,
      }
    case 'image':
      return {
        kind: 'image',
        mediaType: block.source?.media_type ?? '',
        data: block.source?.data ?? '',
        url: block.source?.url ?? '',
        raw: block,
      }
    default:
      return { kind: 'unknown', type: block.type, raw: block }
  }
}

/**
 * Blocks of one message. `content` is an array on an assistant record and on a
 * user record that carries a tool result, and a plain string on a typed
 * prompt, so both spellings are handled here rather than at every call site.
 */
export function blocksOf(content: CodeBlock[] | string | undefined): TypedBlock[] {
  if (typeof content === 'string') {
    return content ? [{ kind: 'text', text: content, raw: { type: 'text', text: content } }] : []
  }
  if (!Array.isArray(content)) return []
  return content
    .filter((block): block is CodeBlock => Boolean(block) && typeof block === 'object')
    .map(classifyBlock)
}

/** Where an overflowed tool result was written, and how big it is. */
export type PersistedOutput = {
  /** The file name only. The path the record carried never leaves this module. */
  name: string
  /** Bytes, from persistedOutputSize. Null when the record states none. */
  size: number | null
  /**
   * Characters, from the message the scalar form writes. Not the same as
   * bytes, so it is kept apart rather than passed off as a size.
   */
  characters: number | null
}

/** Anchored on the folder and the extension, so nothing else can match. */
const PERSISTED_PATH = /[\\/]tool-results[\\/]([A-Za-z0-9._-]{1,200}\.txt)/
const PERSISTED_CHARACTERS = /\(([\d,]+)\s+characters/

/**
 * The sidecar an oversized tool result was written to, when the record names
 * one. Claude Code writes the marker two ways and both appear in the archive.
 *
 * The structured form puts `persistedOutputPath` and `persistedOutputSize` on
 * the `toolUseResult` object. The scalar form makes `toolUseResult` a string,
 * an error sentence with the path in the middle of it.
 *
 * Only the file name is returned. Not every overflowed result carries a
 * marker, and where one is missing the file is usually named after the call,
 * so a caller may fall back to `<tool_use_id>.txt` and treat a 404 as absent.
 */
export function persistedOutputOf(record: CodeRecord): PersistedOutput | null {
  const result = record.toolUseResult

  if (typeof result === 'string') {
    const path = PERSISTED_PATH.exec(result)
    const name = path ? toolResultName(path[1]) : ''
    if (!name) return null
    const characters = PERSISTED_CHARACTERS.exec(result)
    return {
      name,
      size: null,
      characters: characters ? Number(characters[1].replaceAll(',', '')) : null,
    }
  }

  if (!result || typeof result !== 'object') return null
  const fields = result as { persistedOutputPath?: unknown; persistedOutputSize?: unknown }
  if (typeof fields.persistedOutputPath !== 'string') return null
  const name = toolResultName(fields.persistedOutputPath)
  if (!name) return null
  return {
    name,
    size: typeof fields.persistedOutputSize === 'number' ? fields.persistedOutputSize : null,
    characters: null,
  }
}

/**
 * The subagent transcript a `Task` call produced, when the record names one.
 *
 * Measured over 60 parent sessions holding 146 transcripts and 87 Task calls,
 * read from the archive on this machine. The link is `toolUseResult.agentId`
 * on the record that carried the Task result. It is the bare id, with no
 * `agent-` prefix, and `agent-<id>.jsonl` is the file. It covered 103 of the
 * 146 transcripts.
 *
 * Nothing links the other way. A Task `tool_use` id appears nowhere inside a
 * transcript, 0 of 146. The transcript's own `agentId` matched its file name
 * on all 146, so the file is self describing once opened, but that is no help
 * in finding it from the parent.
 *
 * 37 of 146 are named by nothing in their parent session at all, so a view
 * that only nests transcripts under a Task call would hide a quarter of them.
 * List them on the session as well.
 */
export function subagentIdOf(record: CodeRecord): string {
  const result = record.toolUseResult
  if (!result || typeof result !== 'object') return ''
  const id = (result as { agentId?: unknown }).agentId
  return typeof id === 'string' ? id : ''
}

/** Every text part of a tool result, whatever shape the result took. */
export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const part of content) {
    if (typeof part === 'string') parts.push(part)
    else if (part && typeof part === 'object' && typeof (part as CodeBlock).text === 'string') {
      parts.push((part as CodeBlock).text as string)
    }
  }
  return parts.join('\n')
}

// Reading a session

export type SessionLine = {
  /** Zero based, indexing the same array /api/cc/lines returns. */
  line: number
  start: number
  /** Bytes, excluding the newline. */
  length: number
  record: CodeRecord
}

export type SessionWindow = {
  /** First line in the window, zero based. */
  from: number
  /** One past the last line in the window. */
  to: number
  /** Lines in the file, so a view can say how much is not shown. */
  totalLines: number
  lines: SessionLine[]
  /** True when line 0 sits before the window, so there is earlier to load. */
  hasEarlier: boolean
  /** Lines that held no valid JSON. A partial final line is not one of these. */
  skipped: number
  /** Set when the last line of the file is partial, so it is being written. */
  truncatedTail: boolean
  /** Set when the window stopped short of the target to stay under the byte cap. */
  cappedByBytes: boolean
}

/**
 * Conversation records on first paint. The biggest session here holds tens of
 * thousands of lines and drawing them all locks the tab, so the view opens on
 * the tail and offers a load earlier control.
 */
export const DEFAULT_WINDOW_RECORDS = 200

/** Lines guessed per conversation record while walking backwards. */
const LINES_PER_RECORD = 4

/** Extra Range requests one window may spend hunting for its record target. */
const MAX_EXTENSIONS = 4

/** Bytes one Range request may pull. */
const MAX_WINDOW_BYTES = 8 * 1024 * 1024

/**
 * How large a session may be before the whole file fallback refuses. The
 * fallback only runs when the server ignores a Range header, which the bundled
 * server never does. A 76.7 MB read on a phone would not end well, so it is
 * better to say why than to try.
 */
export const FULL_FILE_CEILING = 16 * 1024 * 1024

const isConversation = (record: CodeRecord) =>
  record.type === 'user' || record.type === 'assistant'

/**
 * Reads one session by byte range, driven by the line index the server built.
 * A window of lines costs one request whatever its length. If the server
 * answers 200 to a Range request the whole file is read once and kept, the
 * same fallback ConversationReader has, guarded by a size ceiling.
 *
 * A subagent transcript holds the same record shapes in the same JSON Lines
 * form, so it gets the same reader with a different pair of URLs rather than
 * a second class that would drift.
 */
export class SessionReader {
  readonly dir: string
  readonly id: string
  readonly session: CodeSession
  /** Null for the session itself, set for one of its subagent transcripts. */
  readonly subagent: CodeSubagent | null
  private readonly bytesHref: string
  private readonly linesHref: string
  private indexLoad: Promise<{ size: number; mtime: number; lines: [number, number][] }> | null =
    null
  private rangeSupported = true
  private fullBytes: Uint8Array | null = null
  private fullBytesLoad: Promise<Uint8Array> | null = null

  constructor(session: CodeSession, subagent?: CodeSubagent | null) {
    this.session = session
    this.dir = session.dir
    this.id = session.id
    this.subagent = subagent ?? null
    this.bytesHref = subagent
      ? subagentUrl(session.dir, session.id, subagent.name)
      : sessionUrl(session.dir, session.id)
    this.linesHref = subagent
      ? sublinesUrl(session.dir, session.id, subagent.name)
      : linesUrl(session.dir, session.id)
  }

  get usingFallback() {
    return !this.rangeSupported
  }

  /** The line index, fetched once per reader. */
  lines(signal?: AbortSignal) {
    // The index is shared across opens of this reader. The caller's abort
    // signal must not be attached to that fetch: React Strict Mode aborts the
    // first mount, and a cached rejected promise would leave the next open
    // showing a skeleton forever.
    this.indexLoad ??= fetch(this.linesHref)
      .then(async (response) => {
        if (!response.ok) throw await readError(response, 'line index')
        return response.json() as Promise<{
          size: number
          mtime: number
          lines: [number, number][]
        }>
      })
      .catch((error) => {
        // A failed index must not poison the reader. The next open retries.
        this.indexLoad = null
        throw error
      })
    return abortable(this.indexLoad, signal)
  }

  /** The tail of the session, holding up to `records` conversation records. */
  readTail(records = DEFAULT_WINDOW_RECORDS, signal?: AbortSignal): Promise<SessionWindow> {
    return this.readBefore(Number.POSITIVE_INFINITY, records, signal)
  }

  /**
   * The window that ends just before `before`, which is what the load earlier
   * control asks for. Pass the `from` of the window already on screen.
   */
  async readBefore(
    before: number,
    records = DEFAULT_WINDOW_RECORDS,
    signal?: AbortSignal,
  ): Promise<SessionWindow> {
    const index = await this.lines(signal)
    const end = Math.max(0, Math.min(before, index.lines.length))
    if (end === 0) return this.emptyWindow(0)

    const step = records * LINES_PER_RECORD
    // Reading backwards has to reach `end` exactly, or the window leaves a hole
    // under the one already on screen. So the byte cap is applied to the head
    // here, before the request, rather than to the tail inside readLines.
    let reach = backFrom(index.lines, end, step)
    let window = await this.readLines(reach.from, end, signal)
    window.cappedByBytes ||= reach.capped
    let extensions = 0

    // Walk back a chunk at a time until the record target is met. Each step is
    // one more Range request, and in practice the first guess covers it.
    while (
      countConversations(window.lines) < records &&
      window.from > 0 &&
      extensions < MAX_EXTENSIONS &&
      !window.cappedByBytes
    ) {
      extensions++
      reach = backFrom(index.lines, window.from, step)
      if (reach.from === window.from) break
      const earlier = await this.readLines(reach.from, window.from, signal)
      earlier.cappedByBytes ||= reach.capped
      window = mergeWindows(earlier, window)
    }

    return trimToRecords(window, records)
  }

  /**
   * One contiguous run of lines, in a single Range request. `to` is exclusive.
   */
  async readLines(from: number, to: number, signal?: AbortSignal): Promise<SessionWindow> {
    const index = await this.lines(signal)
    const total = index.lines.length
    const start = Math.max(0, Math.min(from, total))
    let stop = Math.max(start, Math.min(to, total))
    if (start === stop) return this.emptyWindow(total, start)

    // Trim the tail of the run rather than the head, so a load earlier step
    // never leaves a hole between the window on screen and the one below it.
    let cappedByBytes = false
    let bytes = 0
    for (let i = start; i < stop; i++) {
      bytes += index.lines[i][1] + 1
      if (bytes > MAX_WINDOW_BYTES && i > start) {
        stop = i
        cappedByBytes = true
        break
      }
    }

    const byteStart = index.lines[start][0]
    const last = index.lines[stop - 1]
    const byteEnd = last[0] + last[1]
    const buffer = await this.readBytes(byteStart, byteEnd, index.size, signal)

    const lines: SessionLine[] = []
    let skipped = 0
    let truncatedTail = false

    for (let i = start; i < stop; i++) {
      const [lineStart, length] = index.lines[i]
      const offset = lineStart - byteStart
      const text = decoder.decode(buffer.subarray(offset, offset + length))
      const record = parseRecord(text)
      if (record) {
        lines.push({ line: i, start: lineStart, length, record })
      } else if (text.trim()) {
        // The last line of a session being written right now is cut mid record.
        // That is not corruption and must not be reported as any.
        if (i === total - 1) truncatedTail = true
        else skipped++
      }
    }

    return {
      from: start,
      to: stop,
      totalLines: total,
      lines,
      hasEarlier: start > 0,
      skipped,
      truncatedTail,
      cappedByBytes,
    }
  }

  /**
   * Every line, in byte capped chunks. Used by the markdown download, which
   * has to cover the turns pagination is holding back.
   */
  async readAll(
    onProgress?: (linesDone: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<SessionWindow> {
    const index = await this.lines(signal)
    const total = index.lines.length
    if (!total) return this.emptyWindow(0)

    const chunks: SessionWindow[] = []
    let at = 0
    while (at < total) {
      const chunk = await this.readLines(at, total, signal)
      chunks.push(chunk)
      at = chunk.to
      onProgress?.(at, total)
      // readLines always advances by at least one line, so this cannot spin.
    }

    return chunks.reduce(mergeWindows)
  }

  private emptyWindow(total: number, at = 0): SessionWindow {
    return {
      from: at,
      to: at,
      totalLines: total,
      lines: [],
      hasEarlier: at > 0,
      skipped: 0,
      truncatedTail: false,
      cappedByBytes: false,
    }
  }

  private async readBytes(
    start: number,
    end: number,
    size: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    if (this.rangeSupported) {
      const response = await fetch(this.bytesHref, {
        headers: { Range: `bytes=${start}-${end - 1}` },
        signal,
      })
      if (response.status === 206) return new Uint8Array(await response.arrayBuffer())
      response.body?.cancel()
      this.rangeSupported = false
    }

    const all = await this.loadFullFile(size, signal)
    return all.subarray(start, end)
  }

  private loadFullFile(size: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (this.fullBytes) return Promise.resolve(this.fullBytes)
    if (size > FULL_FILE_CEILING) {
      return Promise.reject(
        new Error(
          `This server does not answer Range requests, so the whole session has to be read at once. ` +
            `It is ${formatBytes(size)}, over the ${formatBytes(FULL_FILE_CEILING)} ceiling. ` +
            `Serve it through the viewer's own server, which supports Range.`,
        ),
      )
    }
    this.fullBytesLoad ??= fetch(this.bytesHref)
      .then(async (response) => {
        if (!response.ok) throw await readError(response, 'session')
        // Bytes, not text. The line index is in byte offsets, and slicing a
        // JS string by them splits any multi byte character in the file.
        return new Uint8Array(await response.arrayBuffer())
      })
      .then((bytes) => {
        this.fullBytes = bytes
        return bytes
      })
      .catch((error) => {
        this.fullBytesLoad = null
        throw error
      })
    return abortable(this.fullBytesLoad, signal)
  }
}

/**
 * Rejects when `signal` aborts, without aborting `promise` itself. Used so a
 * cached fetch can outlive the view that started it.
 */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortedError(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortedError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        if (signal.aborted) reject(abortedError(signal))
        else resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function abortedError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason
  const error = new Error('The operation was aborted.')
  error.name = 'AbortError'
  return error
}

/**
 * The earliest line that can be read back from `end` inside the byte cap,
 * without going more than `want` lines back. At least one line is always
 * taken, so a single line larger than the cap still loads.
 */
function backFrom(
  spans: readonly [number, number][],
  end: number,
  want: number,
): { from: number; capped: boolean } {
  let bytes = 0
  let from = end
  while (from > 0 && end - from < want) {
    const size = spans[from - 1][1] + 1
    if (bytes + size > MAX_WINDOW_BYTES && from < end) return { from, capped: true }
    bytes += size
    from--
  }
  return { from, capped: false }
}

function countConversations(lines: readonly SessionLine[]): number {
  let count = 0
  for (const line of lines) if (isConversation(line.record)) count++
  return count
}

/** Joins two adjacent windows. `earlier` sits directly before `later`. */
function mergeWindows(earlier: SessionWindow, later: SessionWindow): SessionWindow {
  return {
    from: earlier.from,
    to: later.to,
    totalLines: later.totalLines || earlier.totalLines,
    lines: [...earlier.lines, ...later.lines],
    hasEarlier: earlier.from > 0,
    skipped: earlier.skipped + later.skipped,
    truncatedTail: earlier.truncatedTail || later.truncatedTail,
    cappedByBytes: earlier.cappedByBytes || later.cappedByBytes,
  }
}

/** Drops leading lines so the window holds at most `records` conversations. */
function trimToRecords(window: SessionWindow, records: number): SessionWindow {
  let seen = 0
  let cut = -1
  for (let i = window.lines.length - 1; i >= 0; i--) {
    if (!isConversation(window.lines[i].record)) continue
    seen++
    if (seen > records) {
      cut = i
      break
    }
  }
  if (cut < 0) return window

  const kept = window.lines.slice(cut + 1)
  return {
    ...window,
    // The window now starts at the first line kept, not at the byte range read.
    from: kept.length ? kept[0].line : window.to,
    lines: kept,
    hasEarlier: true,
  }
}

// Folding a window into a display list

export type CodeToolResult = {
  toolUseId: string
  isError: boolean
  /** Every text part of the result, joined. Empty when it carried no text. */
  text: string
  /** Blocks of the result, so an image result still renders. */
  blocks: TypedBlock[]
  /** The `toolUseResult` field of the record that carried it, when present. */
  structured: unknown
  /**
   * Set when the result was too large to keep in the record and was written
   * to a sidecar. The size is known before the fetch, so a view can say what
   * sits behind its expand control without reading it.
   */
  persisted: PersistedOutput | null
  /** The record that carried it, for a reference and a copy control. */
  line: number
  uuid: string
}

export type CodeToolCall = {
  id: string
  name: string
  input: unknown
  /** The assistant record that made the call. */
  line: number
  result: CodeToolResult | null
  /**
   * The subagent transcript this call produced, when its result named one.
   * The file is `agent-<subagentId>.jsonl`. Empty on most calls, including
   * some `Task` calls, so a view must not assume a Task always has one.
   */
  subagentId: string
}

export type CodeTurn = {
  uuid: string
  parentUuid: string | null
  role: 'user' | 'assistant'
  line: number
  timestamp: string | null
  model: string
  /** text, thinking, image and unfamiliar blocks. Tool calls are lifted out. */
  blocks: TypedBlock[]
  toolCalls: CodeToolCall[]
  usage: CodeUsage | null
  /** From the turn_duration record that follows the turn. */
  durationMs: number | null
  /** api_error records that landed against this turn. */
  errors: CodeNote[]
  /** attachment records that landed against this turn. */
  attachments: CodeAttachmentNote[]
  isMeta: boolean
  isSidechain: boolean
  gitBranch: string
  version: string
  cwd: string
  record: CodeRecord
}

export type CodeNote = {
  line: number
  uuid: string
  timestamp: string | null
  subtype: string
  /** The human readable part, when the record carries one. */
  content: string
  record: CodeRecord
}

export type CodeAttachmentNote = {
  line: number
  uuid: string
  timestamp: string | null
  attachmentType: string
  record: CodeRecord
}

export type CompactBoundary = {
  line: number
  uuid: string
  timestamp: string | null
  /** `manual` or `auto`, from compactMetadata. Empty when absent. */
  trigger: string
  /** Tokens held before the compaction, from compactMetadata. */
  preTokens: number | null
  content: string
  record: CodeRecord
}

export type ThreadItem =
  | { kind: 'turn'; turn: CodeTurn }
  | { kind: 'compact'; boundary: CompactBoundary }
  | { kind: 'note'; note: CodeNote }

/** A turn whose parent is not in the thread. Never repaired by reordering. */
export type ChainGap = {
  uuid: string
  /** Null when the record names no parent at all, which is a second root. */
  parentUuid: string | null
  line: number
  /** True when a compact_boundary sits between this turn and the one before. */
  atCompactBoundary: boolean
}

export type SessionSummary = {
  sessionId: string
  cwd: string
  /** From an ai-title record, else a summary record. */
  title: string
  titleSource: 'ai-title' | 'summary' | 'none'
  first: string | null
  last: string | null
  turns: number
  userTurns: number
  assistantTurns: number
  /**
   * Hidden on purpose. A progress record is the streaming trace of an
   * assistant turn that also appears in full, so drawing it would show the
   * same turn twice. Counted so the view can say they are hidden.
   */
  progressCount: number
  /** Results that named a call this window does not hold. */
  toolResultsWithoutCall: number
  /** Calls with no result. Normal at the tail of a running session. */
  toolCallsWithoutResult: number
  /** system records by subtype. */
  systemCounts: Record<string, number>
  /** attachment records by attachment.type. */
  attachmentCounts: Record<string, number>
  /** Known bookkeeping records, by type. Never drawn. */
  metaCounts: Record<string, number>
  /** Record types this build has never heard of, by type. */
  unknownCounts: Record<string, number>
  /** Block types this build has never heard of, by type. */
  unknownBlockCounts: Record<string, number>
  compactBoundaries: number
  /**
   * Every subagent id this window named, in order. A view can subtract these
   * from the transcripts beside the session to find the ones nothing links to.
   * Measured at 37 of 146 in the archive, so that list is never empty for long.
   */
  subagentIds: string[]
  chainGaps: ChainGap[]
  /** Lines that held no valid JSON. A partial final line is not one of these. */
  skippedLines: number
  /** True when the last line of the file is being written. */
  truncatedTail: boolean
  /** True when earlier records exist above this window. */
  partial: boolean
}

export type SessionThread = { items: ThreadItem[]; summary: SessionSummary }

const bump = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1
}

const stringOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** Wraps bare records as lines, for a caller that has no line index. */
export function toLines(records: readonly CodeRecord[], from = 0): SessionLine[] {
  return records.map((record, at) => ({ line: from + at, start: 0, length: 0, record }))
}

/**
 * Folds a window of records into the list the view draws.
 *
 * Turns keep file order. Tool calls hang off the assistant turn that made
 * them, and a result finds its call by `tool_use_id`. A user record that
 * carries nothing but tool results is not a turn, it is the delivery of one.
 * Bookkeeping records are counted into the summary instead of being drawn.
 *
 * The parent chain is reconstructed but never repaired. A compacted session
 * has a real gap at its compact_boundary, and reordering to close it would
 * invent a conversation that did not happen.
 */
export function sessionThread(
  lines: readonly SessionLine[],
  options: { partial?: boolean; skipped?: number; truncatedTail?: boolean } = {},
): SessionThread {
  const items: ThreadItem[] = []
  const callsById = new Map<string, CodeToolCall>()
  const uuids = new Set<string>()

  const summary: SessionSummary = {
    sessionId: '',
    cwd: '',
    title: '',
    titleSource: 'none',
    first: null,
    last: null,
    turns: 0,
    userTurns: 0,
    assistantTurns: 0,
    progressCount: 0,
    toolResultsWithoutCall: 0,
    toolCallsWithoutResult: 0,
    systemCounts: {},
    attachmentCounts: {},
    metaCounts: {},
    unknownCounts: {},
    unknownBlockCounts: {},
    compactBoundaries: 0,
    subagentIds: [],
    chainGaps: [],
    skippedLines: options.skipped ?? 0,
    truncatedTail: options.truncatedTail ?? false,
    partial: options.partial ?? false,
  }

  for (const { record } of lines) if (record.uuid) uuids.add(record.uuid)

  /** Set by a compact_boundary and cleared by the next turn that follows it. */
  let compactPending = false
  let lastTurn: CodeTurn | null = null

  for (const line of lines) {
    const { record } = line
    const when = stringOf(record.timestamp) || null
    if (when) {
      summary.first ??= when
      summary.last = when
    }
    summary.sessionId ||= stringOf(record.sessionId)
    summary.cwd ||= stringOf(record.cwd)

    const classified = classifyRecord(record)

    if (classified.kind === 'progress') {
      summary.progressCount++
      continue
    }

    if (classified.kind === 'title') {
      // An ai-title outranks a summary, whichever order the two arrive in.
      const outranked = summary.titleSource === 'ai-title' && classified.source !== 'ai-title'
      if (classified.title && !outranked) {
        summary.title = classified.title
        summary.titleSource = classified.source
      }
      continue
    }

    if (classified.kind === 'meta') {
      bump(summary.metaCounts, classified.type)
      continue
    }

    if (classified.kind === 'attachment') {
      const note: CodeAttachmentNote = {
        line: line.line,
        uuid: stringOf(record.uuid),
        timestamp: when,
        attachmentType: classified.attachmentType,
        record,
      }
      bump(summary.attachmentCounts, classified.attachmentType || 'unknown')
      // Attached to the turn above it, so it draws where it happened, and
      // counted, so the summary can say how many were folded away.
      if (lastTurn) lastTurn.attachments.push(note)
      continue
    }

    if (classified.kind === 'system') {
      bump(summary.systemCounts, classified.subtype || 'unknown')
      const note: CodeNote = {
        line: line.line,
        uuid: stringOf(record.uuid),
        timestamp: when,
        subtype: classified.subtype,
        content: stringOf(record.content) || errorTextOf(record),
        record,
      }

      if (classified.subtype === 'turn_duration') {
        if (lastTurn) lastTurn.durationMs = typeof record.durationMs === 'number' ? record.durationMs : null
        continue
      }
      if (classified.subtype === 'api_error') {
        if (lastTurn) lastTurn.errors.push(note)
        else items.push({ kind: 'note', note })
        continue
      }
      if (classified.subtype === 'compact_boundary') {
        summary.compactBoundaries++
        compactPending = true
        items.push({
          kind: 'compact',
          boundary: {
            line: line.line,
            uuid: note.uuid,
            timestamp: when,
            trigger: stringOf(record.compactMetadata?.trigger),
            preTokens:
              typeof record.compactMetadata?.preTokens === 'number'
                ? record.compactMetadata.preTokens
                : null,
            content: note.content,
            record,
          },
        })
        continue
      }
      items.push({ kind: 'note', note })
      continue
    }

    if (classified.kind === 'unknown') {
      bump(summary.unknownCounts, classified.type || '(no type)')
      // A record type this build has never seen still draws when it carries a
      // message, which is the whole point of the passthrough.
      if (!record.message) continue
    }

    // What is left is a turn, or the delivery of a tool result.
    const message = record.message
    if (!message) continue

    const blocks = blocksOf(message.content)
    for (const block of blocks) {
      if (block.kind === 'unknown') bump(summary.unknownBlockCounts, block.type || '(no type)')
    }

    const results = blocks.filter((block) => block.kind === 'tool_result')
    // `toolUseResult` is one field on the record, so its sidecar belongs to one
    // result. A record carrying two would leave no way to say which, and
    // guessing would put a wrong byte count under both.
    const persisted = results.length === 1 ? persistedOutputOf(record) : null
    for (const block of results) {
      if (block.kind !== 'tool_result') continue
      const call = callsById.get(block.toolUseId)
      const result: CodeToolResult = {
        toolUseId: block.toolUseId,
        isError: block.isError,
        text: toolResultText(block.content),
        blocks: Array.isArray(block.content) ? blocksOf(block.content as CodeBlock[]) : [],
        structured: record.toolUseResult,
        persisted,
        line: line.line,
        uuid: stringOf(record.uuid),
      }
      const agentId = subagentIdOf(record)
      if (agentId) summary.subagentIds.push(agentId)
      if (call) {
        call.result = result
        call.subagentId = agentId
      } else summary.toolResultsWithoutCall++
    }

    const visible = blocks.filter(
      (block) => block.kind !== 'tool_use' && block.kind !== 'tool_result',
    )
    const hasText = visible.some(
      (block) => block.kind !== 'text' || block.text.trim().length > 0,
    )

    // A user record whose only content is a tool result is the delivery of
    // one, not a turn the reader typed.
    if (results.length && !hasText) continue

    const role: 'user' | 'assistant' =
      record.type === 'assistant' || message.role === 'assistant' ? 'assistant' : 'user'

    const toolCalls: CodeToolCall[] = []
    for (const block of blocks) {
      if (block.kind !== 'tool_use') continue
      const call: CodeToolCall = {
        id: block.id,
        name: block.name,
        input: block.input,
        line: line.line,
        result: null,
        subagentId: '',
      }
      toolCalls.push(call)
      if (block.id) callsById.set(block.id, call)
    }

    const turn: CodeTurn = {
      uuid: stringOf(record.uuid),
      parentUuid: typeof record.parentUuid === 'string' ? record.parentUuid : null,
      role,
      line: line.line,
      timestamp: when,
      model: stringOf(message.model),
      blocks: visible,
      toolCalls,
      usage: message.usage ?? null,
      durationMs: null,
      errors: [],
      attachments: [],
      isMeta: record.isMeta === true,
      isSidechain: record.isSidechain === true,
      gitBranch: stringOf(record.gitBranch),
      version: stringOf(record.version),
      cwd: stringOf(record.cwd),
      record,
    }

    // C7. A gap is reported, never closed. The first turn of a window is
    // exempt, because its parent legitimately sits above the window.
    const isFirstTurn = summary.turns === 0
    const parentMissing = turn.parentUuid ? !uuids.has(turn.parentUuid) : !isFirstTurn
    if (parentMissing && !(isFirstTurn && summary.partial)) {
      summary.chainGaps.push({
        uuid: turn.uuid,
        parentUuid: turn.parentUuid,
        line: turn.line,
        atCompactBoundary: compactPending,
      })
    }
    compactPending = false

    summary.turns++
    if (role === 'assistant') summary.assistantTurns++
    else summary.userTurns++
    items.push({ kind: 'turn', turn })
    lastTurn = turn
  }

  for (const call of callsById.values()) if (!call.result) summary.toolCallsWithoutResult++

  return { items, summary }
}

/** The readable part of an api_error record, which nests its message. */
function errorTextOf(record: CodeRecord): string {
  const error = record.error
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return ''
}

/** Every window into one thread, for a caller that paged through the file. */
export function threadOf(window: SessionWindow): SessionThread {
  return sessionThread(window.lines, {
    partial: window.hasEarlier,
    skipped: window.skipped,
    truncatedTail: window.truncatedTail,
  })
}

// Totals

export type ToolUseCount = { name: string; count: number }

export type SessionStats = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  /**
   * Input plus output only. A cache read is billed differently from fresh
   * input, so folding it in here would overstate every long session.
   */
  totalTokens: number
  toolCalls: ToolUseCount[]
  toolCallCount: number
  models: string[]
  branches: string[]
  versions: string[]
  userRecords: number
  assistantRecords: number
  first: string | null
  last: string | null
  /** Milliseconds between the first and the last timestamp. */
  spanMs: number | null
  /** Sum of every turn_duration record, which is time actually spent working. */
  activeMs: number
}

const numberOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/**
 * Totals over records already read. Nothing here fetches.
 *
 * Usage is counted once per `message.id`. Claude Code writes one record per
 * block group and several records can share a message id, each repeating the
 * same usage object. Measured over a 12 file sample: 71 repeats, and the usage
 * matched on every one. Adding them up would multiply the token total.
 */
export function sessionStats(lines: readonly SessionLine[]): SessionStats {
  const stats: SessionStats = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    toolCalls: [],
    toolCallCount: 0,
    models: [],
    branches: [],
    versions: [],
    userRecords: 0,
    assistantRecords: 0,
    first: null,
    last: null,
    spanMs: null,
    activeMs: 0,
  }

  const countedUsage = new Set<string>()
  const countedCalls = new Set<string>()
  const byTool = new Map<string, number>()
  const models = new Set<string>()
  const branches = new Set<string>()
  const versions = new Set<string>()

  for (const { record, line } of lines) {
    const when = stringOf(record.timestamp)
    if (when) {
      stats.first ??= when
      stats.last = when
    }
    const branch = stringOf(record.gitBranch)
    if (branch) branches.add(branch)
    const version = stringOf(record.version)
    if (version) versions.add(version)

    if (record.type === 'system' && record.subtype === 'turn_duration') {
      stats.activeMs += numberOf(record.durationMs)
    }
    if (record.type === 'user') stats.userRecords++
    if (record.type !== 'assistant') continue
    stats.assistantRecords++

    const message = record.message
    if (!message) continue
    const model = stringOf(message.model)
    if (model) models.add(model)

    const usage = message.usage
    // Fall back to the line number so a record with no message id still counts
    // once, rather than being dropped or counted for every sibling.
    const usageKey = stringOf(message.id) || stringOf(record.requestId) || `line:${line}`
    if (usage && !countedUsage.has(usageKey)) {
      countedUsage.add(usageKey)
      stats.inputTokens += numberOf(usage.input_tokens)
      stats.outputTokens += numberOf(usage.output_tokens)
      stats.cacheReadTokens += numberOf(usage.cache_read_input_tokens)
      stats.cacheCreationTokens += numberOf(usage.cache_creation_input_tokens)
    }

    for (const block of blocksOf(message.content)) {
      if (block.kind !== 'tool_use') continue
      // Deduped by call id for the same reason usage is deduped by message id.
      const key = block.id || `line:${line}:${byTool.size}`
      if (countedCalls.has(key)) continue
      countedCalls.add(key)
      const name = block.name || 'unnamed'
      byTool.set(name, (byTool.get(name) ?? 0) + 1)
      stats.toolCallCount++
    }
  }

  stats.totalTokens = stats.inputTokens + stats.outputTokens
  stats.models = [...models]
  stats.branches = [...branches]
  stats.versions = [...versions]
  stats.toolCalls = [...byTool]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  if (stats.first && stats.last) {
    const from = Date.parse(stats.first)
    const to = Date.parse(stats.last)
    if (Number.isFinite(from) && Number.isFinite(to)) stats.spanMs = Math.max(0, to - from)
  }

  return stats
}

// Search

export type CodeSearchResult = {
  hits: CodeSearchHit[]
  sessionsMatched: number
  truncated: boolean
  sessionsSkipped: number
  /** The last progress record seen, so a finished search can still show one. */
  progress: CodeSearchProgress | null
  /** The done record itself. Null when the stream was cut before it arrived. */
  done: CodeSearchDone | null
}

export type CodeSearchHandlers = {
  onProgress?: (progress: CodeSearchProgress) => void
  onHit?: (hit: CodeSearchHit) => void
}

export type CodeSearchOptions = {
  /** Narrow to one project folder. */
  project?: string
  /** Search tool input and output too. Off by default, it is most of the bytes. */
  tools?: boolean
  signal?: AbortSignal
}

/**
 * Full text search across every session. The scan runs on the server, because
 * 2.0 GB is not going over the wire, and results stream back as newline
 * delimited JSON so the list fills as they land. The query semantics match the
 * claude.ai side: words in any order, all present, double quotes for a phrase.
 */
export async function searchSessions(
  query: string,
  handlers: CodeSearchHandlers = {},
  options: CodeSearchOptions = {},
): Promise<CodeSearchResult> {
  const result: CodeSearchResult = {
    hits: [],
    sessionsMatched: 0,
    truncated: false,
    sessionsSkipped: 0,
    progress: null,
    done: null,
  }
  if (!query.trim()) return result

  const params = new URLSearchParams({ q: query })
  if (options.project) params.set('project', options.project)
  if (options.tools) params.set('tools', '1')

  const response = await fetch(`/api/cc/search?${params}`, { signal: options.signal })
  if (!response.ok) throw await readError(response, 'search')
  if (!response.body) throw new Error('this browser gives no streaming body')

  await readNdjson(response.body, (event) => {
    if (event.kind === 'progress') {
      result.progress = event
      handlers.onProgress?.(event)
    } else if (event.kind === 'hit') {
      result.hits.push(event)
      handlers.onHit?.(event)
    } else if (event.kind === 'done') {
      result.done = event
    }
  })

  if (result.done) {
    result.sessionsMatched = result.done.sessionsMatched
    result.truncated = result.done.truncated
    result.sessionsSkipped = result.done.sessionsSkipped
  } else {
    // No done record means the stream was cut, so the list is short. Say so
    // rather than presenting a partial result as complete.
    result.truncated = true
  }

  return result
}

/**
 * Reads a newline delimited JSON stream. A record split across two chunks is
 * held until its newline arrives, and an unreadable line is skipped rather
 * than ending the search.
 */
async function readNdjson(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: CodeSearchEvent) => void,
): Promise<void> {
  const reader = body.getReader()
  const stream = new TextDecoder()
  let buffer = ''

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += stream.decode(value, { stream: true })

    let cut = buffer.indexOf('\n')
    while (cut >= 0) {
      const line = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 1)
      emit(line, onEvent)
      cut = buffer.indexOf('\n')
    }
  }

  buffer += stream.decode()
  emit(buffer, onEvent)
}

function emit(line: string, onEvent: (event: CodeSearchEvent) => void): void {
  if (!line.trim()) return
  try {
    onEvent(JSON.parse(line) as CodeSearchEvent)
  } catch {
    // A cut stream ends mid record. The done record settles the count.
  }
}
