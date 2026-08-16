// Pure helpers behind a tool row: the one line summary, the readable form of a
// tool name, and the small readers that keep an unknown input shape from
// throwing.
//
// Separate from ToolSummary.tsx so neither file mixes components with plain
// functions, which the lint rule in this repo warns about.
//
// The field names come from reading the archive on this machine, not from
// documentation. Where a field does not exist it is not invented.

export const encoder = new TextEncoder()

export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const str = (source: Record<string, unknown>, key: string): string =>
  typeof source[key] === 'string' ? (source[key] as string) : ''

export const num = (source: Record<string, unknown>, key: string): number | null =>
  typeof source[key] === 'number' ? (source[key] as number) : null

export const list = (source: Record<string, unknown>, key: string): unknown[] =>
  Array.isArray(source[key]) ? (source[key] as unknown[]) : []

export const strings = (source: Record<string, unknown>, key: string): string[] =>
  list(source, key).filter((value): value is string => typeof value === 'string')

/** The last path segment, for a row that has no room for the whole path. */
export const baseName = (value: string): string => value.split(/[\\/]/).pop() || value

/** A command runs to many lines. A row holds one. */
export function firstLine(value: string): string {
  const trimmed = value.trim()
  const cut = trimmed.indexOf('\n')
  return cut < 0 ? trimmed : `${trimmed.slice(0, cut)} …`
}

/** Bytes of a string as it sits on disk, so a size is measured not guessed. */
export const byteLength = (value: string): number => encoder.encode(value).length

const LANGUAGE: Record<string, string> = {
  ts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  php: 'php',
  swift: 'swift',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  md: 'markdown',
  css: 'css',
  scss: 'scss',
  html: 'xml',
  svg: 'xml',
  xml: 'xml',
  sql: 'sql',
}

/** Highlighting language for a path, by extension. Empty when unknown. */
export function languageOf(filePath: string): string {
  const extension = filePath.split('.').pop()?.toLowerCase() ?? ''
  return LANGUAGE[extension] ?? ''
}

/**
 * The name as it reads in a row. An MCP tool is `mcp__<server>__<tool>`, which
 * is unreadable at that length, so the server and the tool are split apart.
 */
export function toolLabel(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  return mcp ? `${mcp[1]} ${mcp[2]}` : name || 'unnamed tool'
}

/** A duration in the shortest form that stays exact enough to be useful. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)} ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${Math.round(seconds % 60)} s`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60} min`
}

/** A model id, shortened for a badge. `claude-opus-4-7` reads as `opus-4-7`. */
export function shortModel(model: string): string {
  return model.replace(/^claude-/, '')
}

const plural = (count: number, singular: string) =>
  `${count.toLocaleString()} ${count === 1 ? singular : `${singular}s`}`

/** The one line that sits in the collapsed row, in the order tools appear. */
export function toolSummary(name: string, rawInput: unknown): string {
  const input = asRecord(rawInput)

  switch (name) {
    case 'Bash': {
      const command = str(input, 'command')
      return command ? firstLine(command) : str(input, 'description')
    }
    case 'Read': {
      const path = str(input, 'file_path')
      const offset = num(input, 'offset')
      const limit = num(input, 'limit')
      const span =
        offset !== null && limit !== null
          ? ` lines ${offset} to ${offset + limit - 1}`
          : offset !== null
            ? ` from line ${offset}`
            : ''
      return `${baseName(path)}${span}`
    }
    case 'Edit':
    case 'MultiEdit': {
      const path = baseName(str(input, 'file_path'))
      const edits = list(input, 'edits').length
      if (edits) return `${path}, ${plural(edits, 'edit')}`
      return input.replace_all === true ? `${path}, every match` : path
    }
    case 'Write':
      return `${baseName(str(input, 'file_path'))}, ${plural(
        byteLength(str(input, 'content')),
        'byte',
      )}`
    case 'Grep': {
      const where = str(input, 'path') || str(input, 'glob')
      return where ? `${str(input, 'pattern')} in ${baseName(where)}` : str(input, 'pattern')
    }
    case 'Glob':
      return str(input, 'pattern')
    case 'WebSearch':
      return str(input, 'query')
    case 'WebFetch':
      return str(input, 'url')
    // Two names for one tool. `Agent` is what current Claude Code writes,
    // `Task` is the older spelling and still fills most of the archive.
    case 'Agent':
    case 'Task': {
      const kind = str(input, 'subagent_type')
      const what = str(input, 'description') || firstLine(str(input, 'prompt'))
      return kind ? `${kind}: ${what}` : what
    }
    case 'TodoWrite': {
      const todos = list(input, 'todos').map(asRecord)
      const done = todos.filter((todo) => str(todo, 'status') === 'completed').length
      return `${plural(todos.length, 'item')}, ${done} done`
    }
    case 'Skill': {
      const skill = str(input, 'skill') || str(input, 'command')
      const args = str(input, 'args')
      return args ? `${skill} ${firstLine(args)}` : skill
    }
    default: {
      // An unfamiliar tool still gets a row worth reading. The first field
      // holding a string is nearly always the one that names the work.
      for (const [key, value] of Object.entries(input)) {
        if (typeof value === 'string' && value.trim()) return `${key}: ${firstLine(value)}`
      }
      const keys = Object.keys(input)
      return keys.length ? keys.join(', ') : ''
    }
  }
}
