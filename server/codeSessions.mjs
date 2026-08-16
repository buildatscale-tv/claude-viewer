// Serves the Claude Code session history kept under ~/.claude, in place.
//
// Endpoints, all mounted by dataMiddleware.mjs:
//   GET /api/cc/catalog                              every project and session, no bodies
//   GET /api/cc/lines/<dir>/<id>                     byte offsets of every line
//   GET /api/cc/session/<dir>/<id>.jsonl             the bytes of one session, Range aware
//   GET /api/cc/tool-result/<dir>/<id>/<name>.txt    one overflowed tool result, Range aware
//   GET /api/cc/subagents/<dir>/<id>                 the transcripts of one session
//   GET /api/cc/subagent/<dir>/<id>/<name>.jsonl     one transcript, Range aware
//   GET /api/cc/sublines/<dir>/<id>/<name>           byte offsets of one transcript
//   GET /api/cc/history                              the prompt history, Range aware
//   GET /api/cc/search?q=&project=&tools=1&subagents=1   streaming search, newline delimited JSON
//
// Two things drive the design.
//
// The folder is private. ~/.claude.json holds mcpServers blocks that can carry
// API keys, and the folder itself holds session tokens, shell snapshots, and
// caches. The served surface is an allowlist of four shapes and nothing else,
// checked twice: a strict regex on the request, then a realpath that has to
// land inside the realpath of the root. The regex alone misses a symlink that
// points out of the tree.
//
// The folder is large. 106 projects, 964 sessions, 1.7 GB here. Nothing reads a
// whole session to build the catalog. Each entry comes from the first and last
// 64 KB of its file, and the result is cached on disk under size:mtime, so only
// a session that changed is read again.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'

const VIEWER_DIR = path.resolve(import.meta.dirname, '..')

/** Where the catalog and the line indexes are kept. Both are git ignored. */
export const CATALOG_CACHE = path.join(VIEWER_DIR, '.cc-catalog.json')
export const LINES_CACHE = path.join(VIEWER_DIR, '.cc-lines')

const CACHE_VERSION = 1

/** How much of each file the catalog is allowed to read, at each end. */
const EDGE_BYTES = 64 * 1024

/** Sessions read at once during a cold build. Disk, not CPU, is the limit. */
const BUILD_WIDTH = 24

const TITLE_LIMIT = 120

/** The same caps the claude.ai search uses, so the two feel the same. */
const HIT_LIMIT = 10000
const PER_SESSION_LIMIT = 5

const NDJSON = 'application/x-ndjson; charset=utf-8'
const PLAIN = 'text/plain; charset=utf-8'

// ---------------------------------------------------------------------------
// The allowlist
// ---------------------------------------------------------------------------

/** A project folder name. Lossy, never decoded, and never a path segment of its own. */
export const DIR_NAME = /^[A-Za-z0-9._-]{1,255}$/

/** A session id, which is the file stem. */
export const UUID_NAME = /^[0-9a-fA-F-]{8,64}$/

/**
 * The name of an overflowed tool result. A name, not an id. The archive holds
 * toolu_0116eAy12RkRYF8LatVmvi8o.txt, bkl83hgd2.txt, and
 * mcp-trello-get_cards_by_list_id-1785870189932.txt, so nothing beyond the
 * character set and the extension can be assumed.
 */
export const TOOL_FILE = /^[A-Za-z0-9._-]{1,200}\.txt$/

/**
 * The name of a subagent transcript. Claude Code writes the agent id into the
 * stem: agent-a76148f for a Task run, agent-aprompt_suggestion-834c0f and
 * agent-acompact-f1df0c for the background runs.
 */
export const SUBAGENT_FILE = /^agent-[A-Za-z0-9._-]{1,64}\.jsonl$/

/**
 * Names that must never be served. The allowlist above already refuses every
 * one of them, because none has the shape of a session. The list is here so a
 * test can name them, and so the next reader can see what is at stake.
 */
export const DENIED = [
  '.claude.json',
  '.credentials.json',
  'settings.json',
  'settings.local.json',
  'debug/',
  'shell-snapshots/',
  'session-env/',
  'statsig/',
  'telemetry/',
  'backups/',
  'daemon/',
  'cache/',
  'uploads/',
  'paste-cache/',
  'file-history/',
  'plugins/',
]

/**
 * Names the shape of a request path, or answers null. Four shapes are served
 * and everything else is refused, so a name nobody thought of is refused too.
 */
export function classifyCodePath(relative) {
  if (typeof relative !== 'string' || !relative) return null
  if (relative.includes('\0') || relative.includes('\\')) return null
  if (relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return null

  if (relative === 'history.jsonl') return { kind: 'history', file: relative }

  const parts = relative.split('/')
  if (parts[0] !== 'projects') return null

  const dir = parts[1]
  if (!dir || dir === '.' || dir === '..' || !DIR_NAME.test(dir)) return null

  if (parts.length === 3 && parts[2].endsWith('.jsonl')) {
    const id = parts[2].slice(0, -'.jsonl'.length)
    if (!UUID_NAME.test(id)) return null
    return { kind: 'session', dir, id, file: relative }
  }

  if (parts.length === 5 && parts[3] === 'tool-results') {
    const id = parts[2]
    const name = parts[4]
    if (!UUID_NAME.test(id) || !TOOL_FILE.test(name)) return null
    return { kind: 'tool-result', dir, id, name, file: relative }
  }

  if (parts.length === 5 && parts[3] === 'subagents') {
    const id = parts[2]
    const name = parts[4]
    if (!UUID_NAME.test(id) || !SUBAGENT_FILE.test(name)) return null
    return { kind: 'subagent', dir, id, name, file: relative }
  }

  return null
}

/** The path of one transcript, in the one form the rest of the module uses. */
export function subagentPath(dir, id, name) {
  return `projects/${dir}/${id}/subagents/${name}`
}

/**
 * H3. The transcripts of one session, by name. Nothing is opened.
 *
 * A symlink is not a transcript. `isFile()` is false for one, which keeps a
 * link that points out of the tree out of the count, the same way the catalog
 * already keeps a symlinked session file out of the session list.
 */
async function countSubagents(sidecarDir) {
  try {
    const entries = await fsp.readdir(path.join(sidecarDir, 'subagents'), { withFileTypes: true })
    return entries.filter((entry) => entry.isFile() && SUBAGENT_FILE.test(entry.name)).length
  } catch {
    return 0
  }
}

/**
 * The transcripts of one session, each one resolved through the allowlist.
 *
 * The listing and the search both reach these files by name from a readdir,
 * which is not a request path, so nothing has checked them yet. A subagents
 * folder that is a symlink out of the tree would otherwise be read.
 */
async function resolvedSubagents(realRoot, dir, id, sidecarDir) {
  const entries = await fsp
    .readdir(path.join(sidecarDir, 'subagents'), { withFileTypes: true })
    .catch(() => [])
  const found = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !SUBAGENT_FILE.test(entry.name)) continue
    const target = await resolveCodePath(realRoot, subagentPath(dir, id, entry.name))
    if (target) found.push({ name: entry.name.slice(0, -'.jsonl'.length), path: target })
  }
  return found
}

/**
 * The path on disk for a request, or null when it is refused.
 *
 * Both checks run. The regex keeps a traversal and a credentials file from ever
 * reaching the disk. The realpath then catches a symlink that sits at an
 * allowed name and points somewhere else, which the regex cannot see.
 */
export async function resolveCodePath(realRoot, relative) {
  if (!realRoot) return null
  const shape = classifyCodePath(relative)
  if (!shape) return null

  const target = path.join(realRoot, shape.file)
  let real
  try {
    real = await fsp.realpath(target)
  } catch {
    return null
  }
  if (!real.startsWith(realRoot + path.sep)) return null
  return real
}

// ---------------------------------------------------------------------------
// Reading the edges of a session
// ---------------------------------------------------------------------------

async function statOrNull(target) {
  try {
    return await fsp.stat(target)
  } catch {
    return null
  }
}

/**
 * The first and last block of a file. Never the middle. A catalog over 1.7 GB
 * that read whole files would take minutes and would gain one field.
 */
async function readEdges(file, size) {
  const handle = await fsp.open(file, 'r')
  try {
    const headLength = Math.min(size, EDGE_BYTES)
    const head = Buffer.allocUnsafe(headLength)
    if (headLength) await handle.read(head, 0, headLength, 0)

    let tail = null
    if (size > headLength) {
      const tailLength = Math.min(size - headLength, EDGE_BYTES)
      tail = Buffer.allocUnsafe(tailLength)
      await handle.read(tail, 0, tailLength, size - tailLength)
    }
    return { head, tail }
  } finally {
    await handle.close()
  }
}

function parseLine(line) {
  if (!line || line.charCodeAt(0) !== 0x7b) return null
  try {
    return JSON.parse(line)
  } catch {
    // A file being written right now ends mid line, and the head of a big file
    // is cut mid line by definition. Neither is corruption.
    return null
  }
}

/** Text of a user record, for the 56 percent of sessions that carry no title. */
function promptText(record) {
  const content = record?.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    // A tool result is a user record too, and it is never the prompt.
    if (block?.type === 'tool_result') return ''
    if (typeof block?.text === 'string') parts.push(block.text)
  }
  return parts.join(' ')
}

const STAMP = /"timestamp":"(\d{4}-\d\d-\d\dT[\d:.]+Z)"/g

function firstStamp(text) {
  STAMP.lastIndex = 0
  return STAMP.exec(text)?.[1] ?? null
}

function lastStamp(text) {
  let found = null
  STAMP.lastIndex = 0
  for (let match = STAMP.exec(text); match; match = STAMP.exec(text)) found = match[1]
  return found
}

function tidy(text) {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  return flat.length > TITLE_LIMIT ? `${flat.slice(0, TITLE_LIMIT - 1)}…` : flat
}

/**
 * Everything the catalog knows about one session, from its two edges.
 *
 * The first and last line usually carry no timestamp. A file opens with
 * permission-mode or file-history-snapshot and ends with last-prompt or
 * summary, so both ends are scanned for the first record that carries one.
 */
export function summariseEdges(headText, tailText, headIsCut) {
  const head = headText.split('\n')
  if (headIsCut) head.pop()
  const tail = tailText ? tailText.split('\n').slice(1) : []

  const out = {
    cwd: '',
    gitBranch: '',
    version: '',
    first: null,
    last: null,
    title: '',
    titleSource: 'none',
  }
  let aiTitle = ''
  let summary = ''
  let prompt = ''
  let wrapped = ''

  const take = (record) => {
    if (!out.cwd && typeof record.cwd === 'string' && record.cwd) out.cwd = record.cwd
    if (!out.gitBranch && typeof record.gitBranch === 'string') out.gitBranch = record.gitBranch
    if (!out.version && typeof record.version === 'string') out.version = record.version
    if (!aiTitle && record.type === 'ai-title' && record.aiTitle) aiTitle = String(record.aiTitle)
    if (!summary && record.type === 'summary' && record.summary) summary = String(record.summary)
    if (prompt || record.type !== 'user' || record.isMeta) return
    const text = promptText(record).trim()
    if (!text) return
    // 41 percent of the prompts that open a session here are a machine written
    // wrapper: <command-name>, <teammate-message>, <bash-input>. A real
    // sentence later in the window makes a better title, so the wrapper is only
    // used when the window holds nothing else.
    if (text.startsWith('<')) wrapped ||= text
    else prompt = text
  }

  for (const line of head) {
    const record = parseLine(line)
    if (!record) continue
    take(record)
    if (!out.first && typeof record.timestamp === 'string') out.first = record.timestamp
  }

  for (const line of tail) {
    const record = parseLine(line)
    if (!record) continue
    take(record)
    if (typeof record.timestamp === 'string') out.last = record.timestamp
  }

  // A session short enough to sit inside the head has no tail to read.
  if (!out.last) {
    for (const line of head) {
      const record = parseLine(line)
      if (record && typeof record.timestamp === 'string') out.last = record.timestamp
    }
  }

  // One long record can fill the whole window, and 12 percent of sessions here
  // open with a file-history-snapshot or a pasted prompt that does. The date is
  // then read out of the raw text instead. It can come from a nested field, so
  // it is right to the second rather than to the record, which is enough to
  // sort and group by.
  if (!out.first) out.first = firstStamp(headText)
  if (!out.last) out.last = lastStamp(tailText) ?? lastStamp(headText)

  if (aiTitle) {
    out.title = tidy(aiTitle)
    out.titleSource = 'ai-title'
  } else if (summary) {
    out.title = tidy(summary)
    out.titleSource = 'summary'
  } else if (prompt || wrapped) {
    out.title = tidy(prompt || wrapped)
    out.titleSource = 'prompt'
  }
  return out
}

async function readSession(file, size) {
  const { head, tail } = await readEdges(file, size)
  return summariseEdges(head.toString('utf8'), tail ? tail.toString('utf8') : '', size > head.length)
}

// ---------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------

async function readCatalogCache() {
  try {
    const parsed = JSON.parse(await fsp.readFile(CATALOG_CACHE, 'utf8'))
    if (parsed?.version === CACHE_VERSION) return parsed
  } catch {
    // A missing or damaged cache costs a rebuild, nothing more.
  }
  return { version: CACHE_VERSION, root: '', entries: {} }
}

async function writeCache(file, body) {
  const temp = `${file}.${process.pid}.tmp`
  try {
    await fsp.mkdir(path.dirname(file), { recursive: true })
    await fsp.writeFile(temp, body, 'utf8')
    await fsp.rename(temp, file)
  } catch {
    // A cache that cannot be written is a slow viewer, not a broken one.
    await fsp.rm(temp, { force: true }).catch(() => {})
  }
}

async function runPool(items, width, worker) {
  let next = 0
  const runners = Array.from({ length: Math.min(width, items.length) }, async () => {
    for (;;) {
      const slot = next++
      if (slot >= items.length) return
      await worker(items[slot], slot)
    }
  })
  await Promise.all(runners)
}

/**
 * Every project and every session, without a message body.
 *
 * The tree is read on every call, because Claude Code writes to it while the
 * viewer is open. Only an entry whose size or mtime moved is read again.
 */
export async function buildCatalog(state, cache) {
  const root = state.realRoot || state.root
  const projectsDir = path.join(root, 'projects')
  const entries = {}
  const projects = []
  let rebuilt = 0

  let dirs = []
  try {
    dirs = await fsp.readdir(projectsDir, { withFileTypes: true })
  } catch {
    dirs = []
  }

  const jobs = []
  for (const dirent of dirs) {
    if (!dirent.isDirectory()) continue
    const dir = dirent.name
    if (!DIR_NAME.test(dir) || dir === '.' || dir === '..') continue

    let files = []
    try {
      files = await fsp.readdir(path.join(projectsDir, dir), { withFileTypes: true })
    } catch {
      // A project folder can vanish while Claude Code cleans up.
      continue
    }

    const folders = new Set(files.filter((e) => e.isDirectory()).map((e) => e.name))
    const project = { dir, cwd: '', cwdExists: false, sessionCount: 0, bytes: 0, newest: null, sessions: [] }
    projects.push(project)

    for (const entry of files) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
      const id = entry.name.slice(0, -'.jsonl'.length)
      if (!UUID_NAME.test(id)) continue
      jobs.push({ project, dir, id, file: path.join(projectsDir, dir, entry.name), hasFolder: folders.has(id) })
    }
  }

  await runPool(jobs, BUILD_WIDTH, async (job) => {
    const stat = await statOrNull(job.file)
    // B2i. A session can disappear between the readdir and the open.
    if (!stat || !stat.isFile()) return

    const key = `${stat.size}:${stat.mtimeMs}`
    const cached = cache.entries[`${job.dir}/${job.id}`]
    let summary = cached && cached.key === key ? cached.summary : null
    if (!summary) {
      try {
        summary = await readSession(job.file, stat.size)
        rebuilt++
      } catch {
        return
      }
    }

    const sidecars = path.join(path.dirname(job.file), job.id)
    const hasToolResults = job.hasFolder
      ? Boolean(await statOrNull(path.join(sidecars, 'tool-results')))
      : false
    // H3. A readdir, never an open. The count is a name count.
    const subagentCount = job.hasFolder ? await countSubagents(sidecars) : 0

    entries[`${job.dir}/${job.id}`] = { key, summary }
    job.project.sessions.push({
      id: job.id,
      dir: job.dir,
      size: stat.size,
      mtime: stat.mtimeMs,
      title: summary.title,
      titleSource: summary.titleSource,
      first: summary.first,
      last: summary.last,
      gitBranch: summary.gitBranch,
      version: summary.version,
      hasToolResults,
      subagentCount,
    })
  })

  for (const project of projects) {
    project.sessions.sort((a, b) => b.mtime - a.mtime)
    project.sessionCount = project.sessions.length
    for (const session of project.sessions) {
      project.bytes += session.size
      const when = session.last ?? new Date(session.mtime).toISOString()
      if (!project.newest || when > project.newest) project.newest = when
      if (!project.cwd) {
        const summary = entries[`${project.dir}/${session.id}`]?.summary
        if (summary?.cwd) project.cwd = summary.cwd
      }
    }
    project.cwdExists = project.cwd ? Boolean(await statOrNull(project.cwd)) : false
  }

  // B2h. A folder with no session at its top level is still a project.
  projects.sort((a, b) => (b.newest ?? '').localeCompare(a.newest ?? ''))

  const history = await statOrNull(path.join(root, 'history.jsonl'))
  return {
    catalog: {
      root: state.root,
      projects,
      hasHistory: Boolean(history?.isFile()),
      historySize: history?.size ?? 0,
    },
    cache: { version: CACHE_VERSION, root, entries },
    rebuilt,
  }
}

// ---------------------------------------------------------------------------
// The line index
// ---------------------------------------------------------------------------

/**
 * Byte offsets of every line, found by scanning for 0x0A over the raw bytes.
 * Bytes rather than text, so a multi byte character cannot be split across two
 * chunks and read as two.
 */
export async function buildLineIndex(file, { chunkSize = 1 << 20 } = {}) {
  const lines = []
  let start = 0
  let position = 0

  const stream = fs.createReadStream(file, { highWaterMark: chunkSize })
  for await (const chunk of stream) {
    let from = 0
    for (;;) {
      const at = chunk.indexOf(0x0a, from)
      if (at < 0) break
      const end = position + at
      lines.push([start, end - start])
      start = end + 1
      from = at + 1
    }
    position += chunk.length
  }

  // A file that ends in a newline leaves nothing here, so no empty last line is
  // reported. A file cut mid line, which a live session is, keeps its last one.
  if (position > start) lines.push([start, position - start])
  return { size: position, lines }
}

// Hashed, because a project folder name runs to 100 characters and a session
// adds a uuid and a transcript name on top of it.
function lineCacheFile(name) {
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 32)
  return path.join(LINES_CACHE, `${hash}.json`)
}

async function readLineIndex(target, cacheName, stat) {
  const key = `${stat.size}:${stat.mtimeMs}`
  const cacheFile = lineCacheFile(cacheName)
  try {
    const cached = JSON.parse(await fsp.readFile(cacheFile, 'utf8'))
    if (cached.key === key) return cached.index
  } catch {
    // No cache yet, or a stale one.
  }
  const index = await buildLineIndex(target)
  const body = { size: index.size, mtime: stat.mtimeMs, lines: index.lines }
  await writeCache(cacheFile, JSON.stringify({ key, index: body }))
  return body
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/**
 * Every spelling of one term that the raw bytes of the file can hold. Ported
 * from rawFormsOf in src/lib/exportData.ts, where it was written to fix a real
 * defect: a search for a curly apostrophe found nothing, because the file holds
 * it as ’.
 */
export function rawFormsOf(part) {
  const forms = new Set()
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
export function parseQuery(query) {
  const trimmed = String(query ?? '').trim()
  const phrase = trimmed.length > 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
  const parts = phrase ? [trimmed.slice(1, -1)] : trimmed.split(/\s+/)

  return parts.filter(Boolean).map((part) => ({
    text: part.toLowerCase(),
    rawForms: rawFormsOf(part).map((form) => form.toLowerCase()),
  }))
}

/** True when every term sits somewhere in the raw bytes given, in some spelling. */
export function rawHasAll(rawLower, terms) {
  return terms.every((term) => term.rawForms.some((form) => rawLower.includes(form)))
}

function firstTerm(lowerText, terms) {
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

function snippetAround(text, at, length) {
  const before = text.slice(Math.max(0, at - 90), at)
  const after = text.slice(at + length, at + length + 140)
  const head = at > 90 ? `…${before}` : before
  const tail = text.length > at + length + 140 ? `${after}…` : after
  return `${head}${text.slice(at, at + length)}${tail}`
}

/** The fields of one record a search reads, in the order they are offered. */
function searchFields(record, wantTools) {
  const fields = []
  const content = record?.message?.content
  if (typeof content === 'string') {
    fields.push({ field: 'text', text: content })
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block?.text === 'string' && block.type !== 'tool_result') {
        fields.push({ field: 'text', text: block.text })
      }
      if (typeof block?.thinking === 'string') fields.push({ field: 'thinking', text: block.thinking })
      if (!wantTools) continue
      if (block?.type === 'tool_use' && block.input) {
        fields.push({ field: 'tool', text: JSON.stringify(block.input) })
      }
      if (block?.type === 'tool_result') {
        const body = block.content
        if (typeof body === 'string') fields.push({ field: 'tool', text: body })
        else if (Array.isArray(body)) {
          for (const part of body) {
            if (typeof part?.text === 'string') fields.push({ field: 'tool', text: part.text })
          }
        }
      }
    }
  }
  return fields
}

/**
 * Scans one session file line by line and reports every line that holds every
 * term. The raw bytes are tested first and only a line that passes is parsed,
 * so a 2 GB archive is never handed to JSON.parse.
 */
export async function searchFile(file, terms, { wantTools = false, limit = PER_SESSION_LIMIT, onHit, stop } = {}) {
  const decoder = new StringDecoder('utf8')
  const stream = fs.createReadStream(file, { highWaterMark: 1 << 18 })
  let carry = ''
  let lineNumber = 0
  let hits = 0
  let bytes = 0

  const consider = (line, index) => {
    if (hits >= limit) return
    if (!rawHasAll(line.toLowerCase(), terms)) return
    const record = parseLine(line)
    if (!record) return
    if (record.type !== 'user' && record.type !== 'assistant') return

    for (const { field, text } of searchFields(record, wantTools)) {
      const found = firstTerm(text.toLowerCase(), terms)
      if (!found) continue
      hits++
      onHit?.({
        line: index,
        uuid: typeof record.uuid === 'string' ? record.uuid : '',
        role: record.type,
        field,
        when: typeof record.timestamp === 'string' ? record.timestamp : null,
        snippet: snippetAround(text, found.at, found.length),
      })
      return
    }
  }

  try {
    for await (const chunk of stream) {
      bytes += chunk.length
      if (hits >= limit || stop?.()) break
      const text = decoder.write(chunk)
      // One lowercase per chunk gates the whole chunk. Without it every line of
      // a 2 GB archive would be lowercased and tested on its own.
      const mayMatch = rawHasAll(text.toLowerCase(), terms)

      let from = 0
      for (;;) {
        const at = text.indexOf('\n', from)
        if (at < 0) break
        let line
        let straddled = false
        if (carry) {
          line = carry + text.slice(from, at)
          carry = ''
          straddled = true
        } else {
          line = text.slice(from, at)
        }
        from = at + 1
        const index = lineNumber++
        // A line that began in an earlier chunk is tested on its own, because
        // no single chunk holds all of it and the gate above could miss it.
        if (mayMatch || straddled) consider(line, index)
        if (hits >= limit) break
      }
      carry += text.slice(from)
    }
  } finally {
    stream.destroy()
  }

  carry += decoder.end()
  if (carry && hits < limit) consider(carry, lineNumber)
  return { hits, bytes }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** Sessions counted by name only, so the manifest never waits on a catalog build. */
async function countSessions(root) {
  let projectCount = 0
  let sessionCount = 0
  let dirs = []
  try {
    dirs = await fsp.readdir(path.join(root, 'projects'), { withFileTypes: true })
  } catch {
    return { projectCount, sessionCount }
  }
  for (const dirent of dirs) {
    if (!dirent.isDirectory()) continue
    projectCount++
    try {
      const files = await fsp.readdir(path.join(root, 'projects', dirent.name))
      sessionCount += files.filter((name) => name.endsWith('.jsonl')).length
    } catch {
      // Counted as a project with no session, which is what B2h asks for.
    }
  }
  return { projectCount, sessionCount }
}

/**
 * The endpoint set, built over the resolved folder.
 *
 * `serveFile` and `sendJson` come from dataMiddleware.mjs. Passing them in
 * keeps one Range implementation for both sources and keeps the two modules
 * free of a cycle.
 */
export function createCodeRoutes({ state, ready, serveFile, sendJson }) {
  let cache = null
  let building = null

  // One build at a time. Two tabs asking at once would otherwise read the tree
  // twice and race over the cache file.
  function catalog() {
    if (!building) {
      building = (async () => {
        if (!cache) cache = await readCatalogCache()
        const root = state.realRoot || state.root
        const usable = cache.root === root ? cache : { version: CACHE_VERSION, root: '', entries: {} }
        const result = await buildCatalog(state, usable)
        if (result.rebuilt) await writeCache(CATALOG_CACHE, JSON.stringify(result.cache))
        cache = result.cache
        return result.catalog
      })().finally(() => {
        building = null
      })
    }
    return building
  }

  async function manifest() {
    const base = {
      configured: Boolean(state.root),
      root: state.root,
      source: state.source,
      platform: state.platform,
      tried: state.tried,
      projectCount: 0,
      sessionCount: 0,
      hasHistory: false,
    }
    if (!state.root) return base
    const counts = await countSessions(state.realRoot || state.root)
    const history = await statOrNull(path.join(state.realRoot || state.root, 'history.jsonl'))
    return { ...base, ...counts, hasHistory: Boolean(history?.isFile()) }
  }

  async function serveAllowed(req, res, relative, type) {
    const target = await resolveCodePath(state.realRoot, relative)
    if (!target) {
      sendJson(res, 404, { error: 'no such session file' })
      return
    }
    await serveFile(req, res, target, type)
  }

  async function serveLines(req, res, relative) {
    const target = await resolveCodePath(state.realRoot, relative)
    if (!target) {
      sendJson(res, 404, { error: 'no such session file' })
      return
    }
    const stat = await statOrNull(target)
    if (!stat?.isFile()) {
      sendJson(res, 404, { error: 'no such session file' })
      return
    }
    sendJson(res, 200, await readLineIndex(target, relative, stat))
  }

  /**
   * The transcripts of one session. The dates come from the two edges of each
   * file, the same read the catalog does, because a listing with no date is
   * hard to order and there are rarely more than a handful.
   */
  async function serveSubagents(req, res, dir, id) {
    const folder = await resolveCodePath(state.realRoot, `projects/${dir}/${id}.jsonl`)
    if (!folder) {
      sendJson(res, 404, { error: 'no such session file' })
      return
    }
    const sidecars = path.join(path.dirname(folder), id)
    const agents = []
    for (const entry of await resolvedSubagents(state.realRoot, dir, id, sidecars)) {
      const stat = await statOrNull(entry.path)
      if (!stat?.isFile()) continue
      let edges = { first: null, last: null }
      try {
        edges = await readSession(entry.path, stat.size)
      } catch {
        // A transcript being written right now still belongs in the list.
      }
      agents.push({
        name: entry.name,
        size: stat.size,
        mtime: stat.mtimeMs,
        first: edges.first,
        last: edges.last,
      })
    }
    sendJson(res, 200, { agents })
  }

  async function search(req, res, url) {
    const query = url.searchParams.get('q') ?? ''
    const terms = parseQuery(query)
    const only = url.searchParams.get('project') ?? ''
    const wantTools = url.searchParams.get('tools') === '1'
    // H4. Off by default. The transcripts roughly double the file count and
    // most searches are looking for what the session itself said.
    const wantSubagents = url.searchParams.get('subagents') === '1'

    res.writeHead(200, { 'content-type': NDJSON, 'cache-control': 'no-store' })
    const write = (record) => res.write(`${JSON.stringify(record)}\n`)

    if (!terms.length) {
      write({ kind: 'done', hits: 0, sessionsMatched: 0, truncated: false, sessionsSkipped: 0 })
      res.end()
      return
    }

    // B4g. Without this an impatient reader leaves a full scan running.
    let aborted = false
    req.on('close', () => {
      aborted = true
    })

    const found = await catalog()
    const root = state.realRoot || state.root
    const files = []
    for (const project of found.projects) {
      if (only && project.dir !== only) continue
      for (const session of project.sessions) {
        const base = path.join(root, 'projects', project.dir, session.id)
        files.push({ dir: project.dir, id: session.id, title: session.title, path: `${base}.jsonl` })
        if (!wantSubagents || !session.subagentCount) continue
        for (const entry of await resolvedSubagents(state.realRoot, project.dir, session.id, base)) {
          files.push({
            dir: project.dir,
            id: session.id,
            title: session.title,
            // The transcript has no title of its own, so a hit carries the
            // session title and names the transcript separately.
            agent: entry.name,
            path: entry.path,
          })
        }
      }
    }

    let hits = 0
    let sessionsMatched = 0
    let sessionsSkipped = 0
    let truncated = false
    let bytes = 0
    let filesDone = 0

    for (const file of files) {
      if (aborted) break
      if (hits >= HIT_LIMIT) {
        // The cap is reached, so the rest is never opened. Counting it here is
        // what lets the reader be told the answer is short.
        truncated = true
        sessionsSkipped++
        continue
      }
      let matched = 0
      try {
        const result = await searchFile(file.path, terms, {
          wantTools,
          stop: () => aborted,
          onHit: (hit) => {
            matched++
            hits++
            const head = { kind: 'hit', dir: file.dir, id: file.id, title: file.title }
            if (file.agent) head.agent = file.agent
            write({ ...head, ...hit })
          },
        })
        bytes += result.bytes
      } catch {
        // A session removed mid search is skipped, not an error for the lot.
      }
      if (matched) sessionsMatched++
      filesDone++
      if (filesDone % 25 === 0) write({ kind: 'progress', filesDone, filesTotal: files.length, bytes })
    }

    if (!aborted) {
      write({ kind: 'progress', filesDone, filesTotal: files.length, bytes })
      write({ kind: 'done', hits, sessionsMatched, truncated, sessionsSkipped })
    }
    res.end()
  }

  async function handle(req, res, pathname, url) {
    await ready
    if (!state.root) {
      sendJson(res, 409, { error: 'no Claude folder is set' })
      return
    }

    const rest = pathname.slice('/api/cc/'.length)

    if (rest === 'catalog') {
      sendJson(res, 200, await catalog())
      return
    }

    if (rest === 'history') {
      await serveAllowed(req, res, 'history.jsonl', NDJSON)
      return
    }

    if (rest === 'search') {
      await search(req, res, url)
      return
    }

    if (rest.startsWith('session/')) {
      await serveAllowed(req, res, `projects/${rest.slice('session/'.length)}`, NDJSON)
      return
    }

    if (rest.startsWith('tool-result/')) {
      const parts = rest.slice('tool-result/'.length).split('/')
      if (parts.length !== 3) {
        sendJson(res, 404, { error: 'no such tool result' })
        return
      }
      const [dir, id, name] = parts
      await serveAllowed(req, res, `projects/${dir}/${id}/tool-results/${name}`, PLAIN)
      return
    }

    if (rest.startsWith('lines/')) {
      const parts = rest.slice('lines/'.length).split('/')
      if (parts.length !== 2) {
        sendJson(res, 404, { error: 'no such session file' })
        return
      }
      await serveLines(req, res, `projects/${parts[0]}/${parts[1]}.jsonl`)
      return
    }

    if (rest.startsWith('subagents/')) {
      const parts = rest.slice('subagents/'.length).split('/')
      if (parts.length !== 2) {
        sendJson(res, 404, { error: 'no such session file' })
        return
      }
      await serveSubagents(req, res, parts[0], parts[1])
      return
    }

    if (rest.startsWith('subagent/')) {
      const parts = rest.slice('subagent/'.length).split('/')
      if (parts.length !== 3) {
        sendJson(res, 404, { error: 'no such transcript' })
        return
      }
      await serveAllowed(req, res, subagentPath(parts[0], parts[1], parts[2]), NDJSON)
      return
    }

    if (rest.startsWith('sublines/')) {
      const parts = rest.slice('sublines/'.length).split('/')
      if (parts.length !== 3) {
        sendJson(res, 404, { error: 'no such transcript' })
        return
      }
      await serveLines(req, res, subagentPath(parts[0], parts[1], `${parts[2]}.jsonl`))
      return
    }

    sendJson(res, 404, { error: 'no such endpoint' })
  }

  return { handle, manifest, catalog }
}
