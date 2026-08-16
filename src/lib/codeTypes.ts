// Shapes found in a Claude Code session, kept on this machine under
// ~/.claude/projects/<folder>/<uuid>.jsonl. One JSON record per line.
//
// Two rules the export side does not need:
//
// The folder name is a lossy encoding of the working directory. A slash, a dot,
// and a real dash all become "-", so /Users/me/.toolbox and a folder genuinely
// named "Users-me--toolbox" are the same string. Never decode it. The true
// path is the `cwd` field on any record inside the file.
//
// Claude Code adds record types between releases. Every union below keeps an
// unknown case rather than throwing, because a viewer that dies on an
// unfamiliar record is worse than one that shows it as unrecognised.

/** A block inside `message.content`. `content` may also be a plain string. */
export type CodeBlock = {
  type: 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'image' | string
  text?: string
  thinking?: string
  signature?: string
  /** Tool call. */
  id?: string
  name?: string
  input?: unknown
  caller?: unknown
  /** Tool result. */
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
  /** Image. */
  source?: { type?: string; media_type?: string; data?: string; url?: string }
  [key: string]: unknown
}

/** Every block type this build draws. Anything else is passed through. */
export const KNOWN_BLOCK_TYPES = ['text', 'thinking', 'tool_use', 'tool_result', 'image'] as const

export type KnownBlockType = (typeof KNOWN_BLOCK_TYPES)[number]

/**
 * A block after classification, discriminated on `kind`. The last member is the
 * passthrough. A block type this build has never seen still reaches the view
 * with its raw JSON, rather than disappearing or throwing.
 */
export type TypedBlock =
  | { kind: 'text'; text: string; raw: CodeBlock }
  | { kind: 'thinking'; thinking: string; signature: string; raw: CodeBlock }
  | { kind: 'tool_use'; id: string; name: string; input: unknown; raw: CodeBlock }
  | { kind: 'tool_result'; toolUseId: string; isError: boolean; content: unknown; raw: CodeBlock }
  | {
      kind: 'image'
      mediaType: string
      /** Base64 payload of an inline image. Empty when the block only points at one. */
      data: string
      url: string
      raw: CodeBlock
    }
  | { kind: 'unknown'; type: string; raw: CodeBlock }

export type CodeUsage = {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  service_tier?: string
  [key: string]: unknown
}

export type CodeMessage = {
  id?: string
  role?: 'user' | 'assistant' | string
  model?: string
  content?: CodeBlock[] | string
  stop_reason?: string | null
  usage?: CodeUsage
  [key: string]: unknown
}

/** Fields every record carrying a turn shares. */
export type CodeRecordBase = {
  uuid?: string
  parentUuid?: string | null
  timestamp?: string
  sessionId?: string
  cwd?: string
  version?: string
  gitBranch?: string
  userType?: string
  entrypoint?: string
  isSidechain?: boolean | null
  isMeta?: boolean
  /** The model shorthand Claude Code was running under, on newer records. */
  slug?: string
  [key: string]: unknown
}

/**
 * The parse target for one line. Every field is optional and the index
 * signature is open, because this has to accept a record written by a Claude
 * Code newer than this build. Narrow it with `classifyRecord` rather than
 * reading `type` by hand.
 */
export type CodeRecord = CodeRecordBase & {
  type: string
  message?: CodeMessage
  /** On a user record that carries the outcome of a tool call. */
  toolUseResult?: unknown
  /** Two spellings exist across releases. Both point at the calling record. */
  sourceToolUseID?: string
  sourceToolAssistantUUID?: string
  requestId?: string
  promptId?: string
  attributionSkill?: string
  imagePasteIds?: string[]
  permissionMode?: string
  todos?: unknown[]
  /** system records. */
  subtype?: string
  level?: string
  content?: string
  durationMs?: number
  messageCount?: number
  error?: unknown
  cause?: unknown
  compactMetadata?: { trigger?: string; preTokens?: number; [key: string]: unknown }
  /** progress records. */
  data?: unknown
  toolUseID?: string
  parentToolUseID?: string
  /** ai-title records. */
  aiTitle?: string
  /** summary records. */
  summary?: string
  leafUuid?: string
  /** last-prompt records. */
  lastPrompt?: string
  /** mode and permission-mode records. */
  mode?: string
  /** attachment records. */
  attachment?: CodeAttachment
  /** agent-name records. */
  agentName?: string
}

export type CodeAttachment = { type?: string; [key: string]: unknown }

// The record union, discriminated on `type`.
//
// Only the types this build draws are named. Everything else is a
// `MetaRecord` if it is a known bookkeeping record, or an `UnknownRecord` if
// this build has never heard of it. Neither case throws, because Claude Code
// adds record types between releases and a viewer that dies on an unfamiliar
// one is worse than useless.

export type UserRecord = CodeRecord & { type: 'user' }
export type AssistantRecord = CodeRecord & { type: 'assistant' }
export type ProgressRecord = CodeRecord & { type: 'progress' }
export type SystemRecord = CodeRecord & { type: 'system' }
export type AttachmentRecord = CodeRecord & { type: 'attachment' }
export type AiTitleRecord = CodeRecord & { type: 'ai-title' }
export type SummaryRecord = CodeRecord & { type: 'summary' }
export type UnknownRecord = CodeRecord

/** Record types this build knows about. Order follows how often they appear. */
export const KNOWN_RECORD_TYPES = [
  'progress',
  'assistant',
  'user',
  'file-history-snapshot',
  'system',
  'attachment',
  'permission-mode',
  'last-prompt',
  'ai-title',
  'mode',
  'queue-operation',
  'bridge-session',
  'agent-name',
  'summary',
  'file-history-delta',
  'pr-link',
] as const

export type KnownRecordType = (typeof KNOWN_RECORD_TYPES)[number]

/**
 * A record after classification, discriminated on `kind`. `meta` is a record
 * this build knows and never draws. `unknown` is the passthrough, and it still
 * carries the raw record so a view can name the type it did not recognise.
 */
export type ClassifiedRecord =
  | { kind: 'user'; record: UserRecord }
  | { kind: 'assistant'; record: AssistantRecord }
  | { kind: 'progress'; record: ProgressRecord }
  | { kind: 'system'; subtype: string; record: SystemRecord }
  | { kind: 'attachment'; attachmentType: string; record: AttachmentRecord }
  | { kind: 'title'; source: 'ai-title' | 'summary'; title: string; record: CodeRecord }
  | { kind: 'meta'; type: KnownRecordType; record: CodeRecord }
  | { kind: 'unknown'; type: string; record: UnknownRecord }

/** One line of ~/.claude/history.jsonl. */
export type PromptRecord = {
  display: string
  timestamp: number
  project?: string
  pastedContents?: Record<string, unknown>
}

// The catalog the server builds. See /api/cc/catalog.

export type CodeSession = {
  /** The file stem, a uuid. */
  id: string
  /** The folder that holds it, which is also the project id. */
  dir: string
  size: number
  /** Milliseconds, used with size as the cache key for the line index. */
  mtime: number
  title: string
  titleSource: 'ai-title' | 'summary' | 'prompt' | 'none'
  /** ISO 8601. Null when no record in the head or tail carries a timestamp. */
  first: string | null
  last: string | null
  /** Empty when unknown. */
  gitBranch: string
  version: string
  hasToolResults: boolean
  /** Transcripts under <id>/subagents/. Zero for most sessions. */
  subagentCount: number
}

/**
 * One subagent transcript, from /api/cc/subagents. `name` is the file stem,
 * for example `agent-a76148f`. The records inside are the same shapes a
 * session holds, so the same reader and the same fold cover both. Every one
 * of them carries `isSidechain: true` and an `agentId` equal to the stem
 * without its `agent-` prefix.
 */
export type CodeSubagent = {
  name: string
  size: number
  mtime: number
  first: string | null
  last: string | null
}

export type SubagentList = { agents: CodeSubagent[] }

export type CodeProject = {
  /** The folder name under projects/. The id, never decoded into a path. */
  dir: string
  /** The real path, read from a record. Empty when no record carries one. */
  cwd: string
  cwdExists: boolean
  sessionCount: number
  bytes: number
  /** ISO 8601 of the newest session. */
  newest: string | null
  sessions: CodeSession[]
}

export type Catalog = {
  root: string
  projects: CodeProject[]
  hasHistory: boolean
  historySize: number
}

/** The block /api/manifest carries for this source. */
export type CodeManifest = {
  configured: boolean
  root: string
  source: 'flag' | 'environment' | 'saved' | 'default' | 'none'
  /** process.platform on the server, so the setup screen can name the default. */
  platform: string
  tried: string[]
  projectCount: number
  sessionCount: number
  hasHistory: boolean
}

/** One entry of /api/cc/lines. The length excludes the newline. */
export type LineSpan = [start: number, length: number]

export type LineIndex = {
  size: number
  mtime: number
  lines: LineSpan[]
}

// The newline delimited records /api/cc/search streams.

export type CodeSearchProgress = {
  kind: 'progress'
  filesDone: number
  filesTotal: number
  bytes: number
}

export type CodeSearchHit = {
  kind: 'hit'
  dir: string
  id: string
  /** The parent session title. A transcript carries no title of its own. */
  title: string
  /**
   * Zero based. It indexes `/api/cc/lines` for a session hit, and
   * `/api/cc/sublines` for a transcript hit. Read `agent` before using it.
   */
  line: number
  uuid: string
  role: 'user' | 'assistant'
  field: 'text' | 'thinking' | 'tool'
  when: string | null
  snippet: string
  /**
   * Set only when the hit came from a subagent transcript, holding the file
   * stem, for example `agent-a76148f`. Absent for a hit in the session itself.
   * Without it a caller cannot tell which file `line` and `uuid` belong to,
   * and would look a transcript record up in the session and never find it.
   * Only ever present when the search ran with `subagents=1`.
   */
  agent?: string
}

export type CodeSearchDone = {
  kind: 'done'
  hits: number
  sessionsMatched: number
  truncated: boolean
  sessionsSkipped: number
}

export type CodeSearchEvent = CodeSearchProgress | CodeSearchHit | CodeSearchDone
