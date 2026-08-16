import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Catalog, CodeManifest, LineSpan } from '../src/lib/codeTypes.ts'

/** The four shapes that are served. Anything else answers null. */
export type CodePathShape =
  | { kind: 'history'; file: string }
  | { kind: 'session'; dir: string; id: string; file: string }
  | { kind: 'tool-result'; dir: string; id: string; name: string; file: string }
  | { kind: 'subagent'; dir: string; id: string; name: string; file: string }

/** One entry of /api/cc/subagents. The name is the file stem. */
export type SubagentEntry = {
  name: string
  size: number
  mtime: number
  first: string | null
  last: string | null
}

export type CodeRootState = {
  root: string
  /** The realpath of the root. Every served file has to resolve inside it. */
  realRoot: string
  source: CodeManifest['source'] | 'pending'
  tried: string[]
  platform: string
}

export type CodeSearchTerm = { text: string; rawForms: string[] }

export type CodeSessionEdges = {
  cwd: string
  gitBranch: string
  version: string
  first: string | null
  last: string | null
  title: string
  titleSource: 'ai-title' | 'summary' | 'prompt' | 'none'
}

export type CodeHit = {
  line: number
  uuid: string
  role: 'user' | 'assistant'
  field: 'text' | 'thinking' | 'tool'
  when: string | null
  snippet: string
}

/**
 * A hit from a subagent transcript carries the name of that transcript, so the
 * client reads it back through /api/cc/sublines rather than /api/cc/lines. The
 * key is absent on a hit from the session itself.
 */
export type CodeSubagentHit = CodeHit & { agent: string }

export declare const CATALOG_CACHE: string
export declare const LINES_CACHE: string
export declare const DIR_NAME: RegExp
export declare const UUID_NAME: RegExp
export declare const TOOL_FILE: RegExp
export declare const SUBAGENT_FILE: RegExp
export declare const DENIED: string[]

export declare function classifyCodePath(relative: string): CodePathShape | null
export declare function subagentPath(dir: string, id: string, name: string): string
export declare function resolveCodePath(realRoot: string, relative: string): Promise<string | null>
export declare function summariseEdges(
  headText: string,
  tailText: string,
  headIsCut: boolean,
): CodeSessionEdges
export declare function buildCatalog(
  state: CodeRootState,
  cache: { version: number; root: string; entries: Record<string, unknown> },
): Promise<{ catalog: Catalog; cache: { version: number; root: string; entries: Record<string, unknown> }; rebuilt: number }>
export declare function buildLineIndex(
  file: string,
  options?: { chunkSize?: number },
): Promise<{ size: number; lines: LineSpan[] }>
export declare function rawFormsOf(part: string): string[]
export declare function parseQuery(query: string): CodeSearchTerm[]
export declare function rawHasAll(rawLower: string, terms: CodeSearchTerm[]): boolean
export declare function searchFile(
  file: string,
  terms: CodeSearchTerm[],
  options?: {
    wantTools?: boolean
    limit?: number
    onHit?: (hit: CodeHit) => void
    stop?: () => boolean
  },
): Promise<{ hits: number; bytes: number }>

export declare function createCodeRoutes(options: {
  state: CodeRootState
  ready: Promise<unknown>
  serveFile: (
    req: IncomingMessage,
    res: ServerResponse,
    target: string,
    asType?: string,
  ) => Promise<void>
  sendJson: (res: ServerResponse, status: number, body: unknown) => void
}): {
  handle: (req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) => Promise<void>
  manifest: () => Promise<CodeManifest>
  catalog: () => Promise<Catalog>
}
