// Reads the export where it sits. Nothing here writes to the export.
//
// conversations.json is far too large to hold in memory as parsed objects, so
// it is scanned once to record the byte range of every conversation. After that
// a conversation is fetched with a Range request and parsed on its own. The
// index is cached in IndexedDB against the file size and modification time, so
// a replacement export rebuilds itself and an unchanged one loads at once.

import { cacheGet, cacheSet } from './idb'
import type {
  ChatMessage,
  Conversation,
  ConversationMeta,
  LoginEvent,
  Manifest,
  MemoriesFile,
  MemoryFile,
  MemoriesRecord,
  Project,
  User,
} from './types'

export const DATA_URL = (name: string) => `/api/data/${name}`

const QUOTE = 0x22
const BACKSLASH = 0x5c
const OPEN_BRACE = 0x7b
const CLOSE_BRACE = 0x7d
const OPEN_BRACKET = 0x5b
const CLOSE_BRACKET = 0x5d

const decoder = new TextDecoder()

export async function fetchManifest(): Promise<Manifest> {
  const response = await fetch('/api/manifest')
  if (!response.ok) throw new Error(`manifest request failed with ${response.status}`)
  return response.json()
}

/** Points the server at another export folder and keeps the choice. */
export async function setExportRoot(folder: string): Promise<Manifest> {
  const response = await fetch('/api/export-dir', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: folder }),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body?.error ?? `the server answered ${response.status}`)
  return body as Manifest
}

async function fetchJson<T>(name: string): Promise<T> {
  const response = await fetch(DATA_URL(name))
  if (!response.ok) throw new Error(`${name} request failed with ${response.status}`)
  return response.json()
}

export const loadMemories = () => fetchJson<MemoriesFile>('memories.json')

export type NormalizedMemories = {
  conversations_memory: string
  project_memories: Record<string, string>
  memory_files: MemoryFile[]
  /** True when the file is a top-level array, which older exports used. */
  wrapped: boolean
}

/** Turns either export spelling into one record the rest of the app can read. */
export function normalizeMemories(raw: MemoriesFile | null | undefined): NormalizedMemories {
  const wrapped = Array.isArray(raw)
  const record: MemoriesRecord = wrapped ? (raw[0] ?? {}) : (raw ?? {})
  const files = Array.isArray(record.memory_files) ? record.memory_files : []
  return {
    conversations_memory:
      typeof record.conversations_memory === 'string' ? record.conversations_memory : '',
    project_memories:
      record.project_memories && typeof record.project_memories === 'object'
        ? record.project_memories
        : {},
    memory_files: files.filter(
      (file): file is MemoryFile =>
        Boolean(file) && typeof file.path === 'string' && typeof file.content === 'string',
    ),
    wrapped,
  }
}

/** JSON Pointer tokens inside memories.json, for either file spelling. */
export function memoryPointerTokens(
  wrapped: boolean,
  ...tokens: (string | number)[]
): (string | number)[] {
  return wrapped ? [0, ...tokens] : tokens
}
export const loadUsers = () => fetchJson<User[]>('users.json')
export const loadLoginHistory = () => fetchJson<{ login_events: LoginEvent[] }>('login_history.json')
export const loadProject = (fileName: string) => fetchJson<Project>(fileName)

/**
 * Walks the top level array of a huge JSON file and hands back one element at a
 * time with its byte range, without ever holding more than one element.
 *
 * Structural characters are ASCII, and no byte of a multi byte UTF-8 sequence
 * falls below 0x80, so scanning raw bytes is safe for any encoding of the file.
 */
async function streamArrayElements(
  url: string,
  onElement: (start: number, end: number, raw: Uint8Array) => void,
  onProgress?: (bytesRead: number, total: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${url} request failed with ${response.status}`)
  if (!response.body) throw new Error('this browser gives no streaming body')

  const total = Number(response.headers.get('content-length') ?? 0)
  const reader = response.body.getReader()

  let buffer = new Uint8Array(0)
  let bufferStart = 0
  let read = 0

  let depth = 0
  let inString = false
  let escaped = false
  let elementStart = -1
  let lastElementEnd = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break

    read += value.length
    const merged = new Uint8Array(buffer.length + value.length)
    merged.set(buffer)
    merged.set(value, buffer.length)
    const scanFrom = buffer.length
    buffer = merged

    for (let i = scanFrom; i < buffer.length; i++) {
      const byte = buffer[i]

      if (inString) {
        if (escaped) escaped = false
        else if (byte === BACKSLASH) escaped = true
        else if (byte === QUOTE) inString = false
        continue
      }

      if (byte === QUOTE) {
        inString = true
      } else if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
        depth++
        if (depth === 2 && byte === OPEN_BRACE) elementStart = bufferStart + i
      } else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
        depth--
        if (depth === 1 && elementStart >= 0) {
          const end = bufferStart + i + 1
          onElement(elementStart, end, buffer.subarray(elementStart - bufferStart, end - bufferStart))
          elementStart = -1
          lastElementEnd = end
        }
      }
    }

    // Keep only the bytes of the element still being read.
    const keepFrom = elementStart >= 0 ? elementStart : Math.max(lastElementEnd, bufferStart)
    if (keepFrom > bufferStart) {
      buffer = buffer.slice(keepFrom - bufferStart)
      bufferStart = keepFrom
    }

    onProgress?.(read, total)
  }
}

function previewOf(conversation: Conversation): string {
  const messages = conversation.chat_messages ?? []
  const firstHuman = messages.find((message) => message.sender === 'human')
  const source = (firstHuman?.text || messages[0]?.text || conversation.summary || '').trim()
  return source.slice(0, 220)
}

export type IndexProgress = { bytesRead: number; total: number; conversations: number }

export async function buildConversationIndex(
  file: { name: string; size: number; mtime: number },
  onProgress?: (progress: IndexProgress) => void,
  signal?: AbortSignal,
): Promise<ConversationMeta[]> {
  const cacheKey = `index:${file.name}:${file.size}:${Math.round(file.mtime)}`
  const cached = await cacheGet<ConversationMeta[]>(cacheKey)
  if (cached?.length) return cached

  const index: ConversationMeta[] = []
  let position = 0

  await streamArrayElements(
    DATA_URL(file.name),
    (start, end, raw) => {
      const conversation = JSON.parse(decoder.decode(raw)) as Conversation
      index.push({
        index: position++,
        uuid: conversation.uuid,
        name: conversation.name?.trim() || '',
        summary: conversation.summary ?? '',
        created_at: conversation.created_at,
        updated_at: conversation.updated_at,
        messageCount: conversation.chat_messages?.length ?? 0,
        preview: previewOf(conversation),
        start,
        end,
      })
    },
    (bytesRead, total) => onProgress?.({ bytesRead, total, conversations: index.length }),
    signal,
  )

  await cacheSet(cacheKey, index)
  return index
}

/**
 * Fetches one conversation by byte range. If the server ignores the Range
 * header the whole file is read once and kept, which is slower but still right.
 */
export class ConversationReader {
  private fullFile: Conversation[] | null = null
  private fullFileLoad: Promise<Conversation[]> | null = null
  private rangeSupported = true
  private readonly fileName: string

  constructor(fileName: string) {
    this.fileName = fileName
  }

  get usingFallback() {
    return !this.rangeSupported
  }

  async read(meta: ConversationMeta): Promise<Conversation> {
    if (this.rangeSupported) {
      const response = await fetch(DATA_URL(this.fileName), {
        headers: { Range: `bytes=${meta.start}-${meta.end - 1}` },
      })
      if (response.status === 206) return JSON.parse(await response.text()) as Conversation
      response.body?.cancel()
      this.rangeSupported = false
    }

    const all = await this.loadFullFile()
    const found = all[meta.index]
    if (found?.uuid === meta.uuid) return found
    const byUuid = all.find((conversation) => conversation.uuid === meta.uuid)
    if (!byUuid) throw new Error(`conversation ${meta.uuid} is not in the file`)
    return byUuid
  }

  private loadFullFile(): Promise<Conversation[]> {
    if (this.fullFile) return Promise.resolve(this.fullFile)
    this.fullFileLoad ??= fetch(DATA_URL(this.fileName))
      .then((response) => response.json())
      .then((all: Conversation[]) => {
        this.fullFile = all
        return all
      })
    return this.fullFileLoad
  }
}

export type SearchHit = {
  meta: ConversationMeta
  /** Where the match sits. A message hit also carries its position. */
  field: 'title' | 'summary' | 'message'
  /** Position in chat_messages, or -1 for a title or summary match. */
  messageIndex: number
  messageUuid: string
  sender: string
  created_at: string
  snippet: { before: string; match: string; after: string }
}

export type SearchProgress = { bytesRead: number; total: number; hits: number }

/**
 * How many hits are collected before the search stops opening conversations.
 * The number of conversations is not capped. A search for "the" over a 116 MB
 * export opens all 1,350 conversations that hold it and lists 5,640 hits in
 * about three seconds, so this cap never bites on an export of that size. It
 * guards a far larger one, where the cost is drawing the list rather than
 * reading the file.
 */
export const HIT_LIMIT = 10000

/** How many message hits one conversation can contribute. */
const PER_CONVERSATION_LIMIT = 5

export type SearchResult = {
  hits: SearchHit[]
  /** Conversations that gave at least one hit, which is what the list shows. */
  conversationsMatched: number
  /** Set when the search stopped at HIT_LIMIT, so later hits are missing. */
  truncated: boolean
  /**
   * Conversations that held every term but were never opened, because the hit
   * cap had been reached. The raw test is cheap, so counting them costs
   * nothing and the reader is told what was left out.
   */
  conversationsSkipped: number
}

type Term = {
  /** Lowercased, in the form it takes in parsed text. */
  text: string
  /**
   * The same term in every form the raw file can hold it. A quote or a
   * backslash is stored escaped, so `the "ease" function` sits in the bytes as
   * `the \"ease\" function`. This export also writes every character above
   * plain ASCII as a \uXXXX escape, so a curly apostrophe or an en dash needs
   * that spelling too. The plain form alone drops the conversation before it is
   * ever opened.
   */
  rawForms: string[]
}

/** Every spelling of one term that the raw bytes of the file can hold. */
function rawFormsOf(part: string): string[] {
  const forms = new Set<string>()
  // Both cases, because a \uXXXX escape carries the code point and no amount of
  // lowercasing the file turns É into é.
  for (const value of [part, part.toLowerCase()]) {
    const json = JSON.stringify(value).slice(1, -1)
    forms.add(value)
    forms.add(json)
    forms.add(
      json.replace(
        /[^ -~]/g,
        (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
      ),
    )
  }
  return [...forms]
}

/**
 * Splits a query into terms. Whitespace separates terms and every term has to
 * be present, in any order. A query wrapped in double quotes is one exact
 * phrase, which is also the way to search text that holds a quote.
 */
function parseQuery(query: string): Term[] {
  const trimmed = query.trim()
  const phrase = trimmed.length > 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
  const parts = phrase ? [trimmed.slice(1, -1)] : trimmed.split(/\s+/)

  return parts
    .filter(Boolean)
    .map((part) => ({ text: part.toLowerCase(), rawForms: rawFormsOf(part) }))
}

/** True when every term sits somewhere in the raw bytes of one conversation. */
function rawHasAll(rawLower: string, terms: Term[]): boolean {
  return terms.every((term) => term.rawForms.some((form) => rawLower.includes(form)))
}

/**
 * Where to cut a snippet. Every term has to be in the text, and the snippet is
 * built around whichever term lands first, so the reader sees the match in the
 * place it starts.
 */
function firstTerm(lowerText: string, terms: Term[]): { at: number; length: number } | null {
  let at = -1
  let length = 0
  for (const term of terms) {
    const found = lowerText.indexOf(term.text)
    if (found < 0) return null
    if (at < 0 || found < at) {
      at = found
      length = term.text.length
    }
  }
  return at < 0 ? null : { at, length }
}

/**
 * Everything in a message that the viewer can show, in one string. Tool calls
 * and their results are included, so a search covers what is on screen.
 */
function searchableText(message: ChatMessage): string {
  const parts: string[] = []

  for (const block of message.content ?? []) {
    if (typeof block.text === 'string') parts.push(block.text)
    if (typeof block.thinking === 'string') parts.push(block.thinking)
    if (block.type === 'tool_use' && block.input) parts.push(JSON.stringify(block.input))
    if (block.type === 'tool_result' && Array.isArray(block.content)) {
      for (const part of block.content) {
        if (part && typeof part === 'object' && 'text' in part) parts.push(String(part.text))
      }
    }
  }

  // The `text` field repeats what the blocks already hold, so adding both would
  // show a short message twice in its own snippet. It is only a fallback, for a
  // message that carries no block at all.
  if (!parts.length && message.text) parts.push(message.text)

  for (const attachment of message.attachments ?? []) {
    if (attachment.file_name) parts.push(attachment.file_name)
    if (attachment.extracted_content) parts.push(attachment.extracted_content)
  }

  return parts.filter(Boolean).join('\n')
}

function snippetAround(text: string, at: number, length: number) {
  const before = text.slice(Math.max(0, at - 90), at)
  return {
    before: (at > 90 ? '…' : '') + before,
    match: text.slice(at, at + length),
    after: text.slice(at + length, at + length + 140) + (text.length > at + length + 140 ? '…' : ''),
  }
}

/**
 * Full text search over every message. The raw bytes of each conversation are
 * tested first, which is cheap, and only a conversation that matches is parsed.
 */
export async function searchConversations(
  file: { name: string },
  index: ConversationMeta[],
  query: string,
  onProgress?: (progress: SearchProgress) => void,
  signal?: AbortSignal,
): Promise<SearchResult> {
  const terms = parseQuery(query)
  const hits: SearchHit[] = []
  let position = 0
  let conversationsMatched = 0
  let conversationsSkipped = 0

  if (!terms.length) {
    return { hits, conversationsMatched, truncated: false, conversationsSkipped }
  }

  await streamArrayElements(
    DATA_URL(file.name),
    (_start, _end, raw) => {
      const slot = position++
      const meta = index[slot]
      if (!meta) return

      const rawText = decoder.decode(raw)
      if (!rawHasAll(rawText.toLowerCase(), terms)) return

      // The cap is tested once per conversation, so the last conversation
      // listed keeps all of its hits. The raw test carries on after that, which
      // is cheap, so the reader is told how much was left unopened.
      if (hits.length >= HIT_LIMIT) {
        conversationsSkipped++
        return
      }

      const conversation = JSON.parse(rawText) as Conversation
      const before = hits.length
      let perConversation = 0

      const titleAt = firstTerm(meta.name.toLowerCase(), terms)
      if (titleAt) {
        hits.push({
          meta,
          field: 'title',
          messageIndex: -1,
          messageUuid: meta.uuid,
          sender: 'title',
          created_at: meta.created_at,
          snippet: snippetAround(meta.name, titleAt.at, titleAt.length),
        })
      }

      // The summary is written by Claude, not by either speaker, so a match
      // there belongs to the conversation rather than to any one message.
      const summary = conversation.summary ?? ''
      const summaryAt = firstTerm(summary.toLowerCase(), terms)
      if (summaryAt) {
        hits.push({
          meta,
          field: 'summary',
          messageIndex: -1,
          messageUuid: meta.uuid,
          sender: 'summary',
          created_at: meta.created_at,
          snippet: snippetAround(summary, summaryAt.at, summaryAt.length),
        })
      }

      conversation.chat_messages?.forEach((message, messageIndex) => {
        if (perConversation >= PER_CONVERSATION_LIMIT) return
        const haystack = searchableText(message)
        const found = firstTerm(haystack.toLowerCase(), terms)
        if (!found) return
        perConversation++
        hits.push({
          meta,
          field: 'message',
          messageIndex,
          messageUuid: message.uuid,
          sender: message.sender,
          created_at: message.created_at,
          snippet: snippetAround(haystack, found.at, found.length),
        })
      })

      // A conversation can hold every term across different messages and still
      // have no single message that holds them all. Only a conversation that
      // gave a hit is counted, so the count matches the list.
      if (hits.length > before) conversationsMatched++
    },
    (bytesRead, total) => onProgress?.({ bytesRead, total, hits: hits.length }),
    signal,
  )

  return { hits, conversationsMatched, truncated: conversationsSkipped > 0, conversationsSkipped }
}
