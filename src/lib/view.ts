import { formatBytes, formatCount, formatDate, monthKey } from './format'
import type { Catalog, CodeProject, CodeSession } from './codeTypes'
import type { ConversationMeta, ExportFileInfo, MemoryFile, Project } from './types'

/**
 * Which archive is open. The claude.ai export is one folder of JSON files, and
 * Claude Code is the session history under ~/.claude. They share the shell, so
 * every list, address, and key press carries the source with it.
 */
export type Source = 'export' | 'code'

/** Which sidebar tab owns the list under the filter field. */
export type Section =
  | 'conversations'
  | 'projects'
  | 'memories'
  | 'activity'
  | 'code-sessions'
  | 'code-projects'
  | 'code-prompts'

/** What the main pane is showing, holding the record it needs to draw. */
export type View =
  | { kind: 'welcome' }
  | { kind: 'setup' }
  | { kind: 'conversation'; meta: ConversationMeta; focusMessageUuid?: string }
  | { kind: 'project'; uuid: string; file: ExportFileInfo }
  | { kind: 'memory'; scope: 'global' }
  | { kind: 'memory'; scope: 'project'; projectUuid: string }
  | { kind: 'memory'; scope: 'file'; path: string }
  | { kind: 'activity' }
  | { kind: 'search'; query: string }
  | { kind: 'code-welcome' }
  | { kind: 'code-setup' }
  | { kind: 'code-session'; session: CodeSession; focusMessageUuid?: string }
  | { kind: 'code-project'; project: CodeProject }
  | { kind: 'code-prompts' }
  | { kind: 'code-search'; query: string }

/**
 * The same target named only by uuid. A record cannot go in the address bar,
 * and a pasted address arrives before the export is read, so the route holds
 * the identifier and the app looks the record up once the index is there.
 */
export type Route =
  | { kind: 'welcome' }
  | { kind: 'setup' }
  | { kind: 'conversation'; uuid: string; messageUuid?: string }
  | { kind: 'project'; uuid: string }
  | { kind: 'memory'; scope: 'global' }
  | { kind: 'memory'; scope: 'project'; projectUuid: string }
  | { kind: 'memory'; scope: 'file'; path: string }
  | { kind: 'activity' }
  | { kind: 'search'; query: string }
  | { kind: 'code-welcome' }
  | { kind: 'code-setup' }
  | { kind: 'code-session'; dir: string; id: string; messageUuid?: string }
  | { kind: 'code-project'; dir: string }
  | { kind: 'code-prompts' }
  | { kind: 'code-search'; query: string }

export type ProjectEntry = { file: ExportFileInfo; project: Project }

/** The tabs of one source, in the order the sidebar shows them. */
export const SECTIONS_OF_SOURCE: Record<Source, Section[]> = {
  export: ['conversations', 'projects', 'memories', 'activity'],
  code: ['code-sessions', 'code-projects', 'code-prompts'],
}

export function sourceOfSection(section: Section): Source {
  return section.startsWith('code-') ? 'code' : 'export'
}

export function sourceOfRoute(route: Route): Source {
  return route.kind.startsWith('code-') ? 'code' : 'export'
}

/** The tab a source opens on, and the one to fall back to. */
export function defaultSection(source: Source): Section {
  return SECTIONS_OF_SOURCE[source][0]
}

/** False for a tab whose whole content is the main pane, so it has no filter. */
export function sectionHasList(section: Section): boolean {
  return section !== 'activity' && section !== 'code-prompts'
}

const QUERY_KEY = 'q='

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // A hand edited address can hold a lone percent sign, which is not fatal.
    return value
  }
}

function queryOf(query: string): string {
  const pair = query.split('&').find((entry) => entry.startsWith(QUERY_KEY))
  return pair ? decode(pair.slice(QUERY_KEY.length)) : ''
}

/**
 * Everything under #/cc. An unrecognised tail becomes the Claude Code overview
 * rather than the export one, so a mistyped address never changes source under
 * the reader.
 */
function parseCodeHash(parts: string[], query: string): Route {
  const [, first, second, third, fourth, fifth] = parts

  if (parts.length === 1) return { kind: 'code-welcome' }
  if (first === 'setup' && parts.length === 2) return { kind: 'code-setup' }
  if (first === 'prompts' && parts.length === 2) return { kind: 'code-prompts' }
  if (first === 's' && second && third) {
    if (parts.length === 4) return { kind: 'code-session', dir: second, id: third }
    if (parts.length === 6 && fourth === 'm' && fifth) {
      return { kind: 'code-session', dir: second, id: third, messageUuid: fifth }
    }
  }
  if (first === 'p' && second && parts.length === 3) return { kind: 'code-project', dir: second }
  if (first === 'search' && parts.length === 2) {
    const text = queryOf(query)
    if (text) return { kind: 'code-search', query: text }
  }
  return { kind: 'code-welcome' }
}

/** Reads a location hash. Anything unrecognised becomes the overview. */
export function parseHash(raw: string): Route {
  const body = raw.startsWith('#') ? raw.slice(1) : raw
  const [path, query = ''] = body.split('?')
  const parts = path.split('/').filter(Boolean).map(decode)
  const [head, first, second, third] = parts

  if (!head) return { kind: 'welcome' }
  if (head === 'cc') return parseCodeHash(parts, query)
  if (head === 'setup' && parts.length === 1) return { kind: 'setup' }
  if (head === 'account' && parts.length === 1) return { kind: 'activity' }
  if (head === 'c' && first) {
    if (parts.length === 2) return { kind: 'conversation', uuid: first }
    if (parts.length === 4 && second === 'm' && third) {
      return { kind: 'conversation', uuid: first, messageUuid: third }
    }
  }
  if (head === 'p' && first && parts.length === 2) return { kind: 'project', uuid: first }
  if (head === 'memory' && first === 'file' && second && parts.length === 3) {
    return { kind: 'memory', scope: 'file', path: second }
  }
  if (head === 'memory' && first && parts.length === 2) {
    return first === 'global'
      ? { kind: 'memory', scope: 'global' }
      : { kind: 'memory', scope: 'project', projectUuid: first }
  }
  if (head === 'search' && parts.length === 1) {
    const text = queryOf(query)
    if (text) return { kind: 'search', query: text }
  }
  return { kind: 'welcome' }
}

export function hashOf(route: Route): string {
  switch (route.kind) {
    case 'setup':
      return '#/setup'
    case 'activity':
      return '#/account'
    case 'conversation':
      return route.messageUuid
        ? `#/c/${encodeURIComponent(route.uuid)}/m/${encodeURIComponent(route.messageUuid)}`
        : `#/c/${encodeURIComponent(route.uuid)}`
    case 'project':
      return `#/p/${encodeURIComponent(route.uuid)}`
    case 'memory':
      if (route.scope === 'global') return '#/memory/global'
      if (route.scope === 'file') return `#/memory/file/${encodeURIComponent(route.path)}`
      return `#/memory/${encodeURIComponent(route.projectUuid)}`
    case 'search':
      return `#/search?q=${encodeURIComponent(route.query)}`
    case 'code-welcome':
      return '#/cc'
    case 'code-setup':
      return '#/cc/setup'
    case 'code-prompts':
      return '#/cc/prompts'
    case 'code-session': {
      // The folder name is the project id and can run past a hundred characters.
      // It is encoded whole and never split on its dashes.
      const base = `#/cc/s/${encodeURIComponent(route.dir)}/${encodeURIComponent(route.id)}`
      return route.messageUuid ? `${base}/m/${encodeURIComponent(route.messageUuid)}` : base
    }
    case 'code-project':
      return `#/cc/p/${encodeURIComponent(route.dir)}`
    case 'code-search':
      return `#/cc/search?q=${encodeURIComponent(route.query)}`
    default:
      return '#/'
  }
}

/**
 * One spelling per route, so a comparison against the address bar never fails
 * on a difference the browser introduced while writing the hash.
 */
export function normalizeHash(raw: string): string {
  return hashOf(parseHash(raw))
}

export function routeOf(view: View): Route {
  switch (view.kind) {
    case 'conversation':
      return { kind: 'conversation', uuid: view.meta.uuid, messageUuid: view.focusMessageUuid }
    case 'project':
      return { kind: 'project', uuid: view.uuid }
    case 'memory':
      if (view.scope === 'global') return { kind: 'memory', scope: 'global' }
      if (view.scope === 'file') return { kind: 'memory', scope: 'file', path: view.path }
      return { kind: 'memory', scope: 'project', projectUuid: view.projectUuid }
    case 'search':
      return { kind: 'search', query: view.query }
    case 'activity':
      return { kind: 'activity' }
    case 'setup':
      return { kind: 'setup' }
    case 'code-session':
      return {
        kind: 'code-session',
        dir: view.session.dir,
        id: view.session.id,
        messageUuid: view.focusMessageUuid,
      }
    case 'code-project':
      return { kind: 'code-project', dir: view.project.dir }
    case 'code-search':
      return { kind: 'code-search', query: view.query }
    case 'code-prompts':
      return { kind: 'code-prompts' }
    case 'code-setup':
      return { kind: 'code-setup' }
    case 'code-welcome':
      return { kind: 'code-welcome' }
    default:
      return { kind: 'welcome' }
  }
}

/** The tab whose list holds this route, or null when no list does. */
export function sectionOf(route: Route): Section | null {
  switch (route.kind) {
    case 'conversation':
    case 'search':
      return 'conversations'
    case 'project':
      return 'projects'
    case 'memory':
      return 'memories'
    case 'activity':
      return 'activity'
    case 'code-session':
    case 'code-search':
      return 'code-sessions'
    case 'code-project':
      return 'code-projects'
    case 'code-prompts':
      return 'code-prompts'
    default:
      return null
  }
}

export type ResolveContext = {
  index: ConversationMeta[]
  indexReady: boolean
  projects: ProjectEntry[]
  projectsReady: boolean
  projectMemories: Record<string, string>
  hasGlobalMemory: boolean
  memoryFiles: MemoryFile[]
  memoriesReady: boolean
  /** Every Claude Code project and session, or null until the server answers. */
  catalog: Catalog | null
  catalogReady: boolean
}

export type Resolved = {
  /** Null while the record is still loading, or when nothing carries that id. */
  view: View | null
  /** True while the file that would answer the address is still being read. */
  pending: boolean
}

/** Turns an address into a view, once the file that answers it has loaded. */
export function resolveView(route: Route, ctx: ResolveContext): Resolved {
  switch (route.kind) {
    case 'conversation': {
      const meta = ctx.index.find((entry) => entry.uuid === route.uuid)
      if (meta) {
        return {
          view: { kind: 'conversation', meta, focusMessageUuid: route.messageUuid },
          pending: false,
        }
      }
      return { view: null, pending: !ctx.indexReady }
    }
    case 'project': {
      const entry = ctx.projects.find((row) => row.project.uuid === route.uuid)
      if (entry) return { view: { kind: 'project', uuid: route.uuid, file: entry.file }, pending: false }
      return { view: null, pending: !ctx.projectsReady }
    }
    case 'memory': {
      if (route.scope === 'global') {
        if (ctx.hasGlobalMemory) return { view: { kind: 'memory', scope: 'global' }, pending: false }
        return { view: null, pending: !ctx.memoriesReady }
      }
      if (route.scope === 'file') {
        if (ctx.memoryFiles.some((file) => file.path === route.path)) {
          return { view: { kind: 'memory', scope: 'file', path: route.path }, pending: false }
        }
        return { view: null, pending: !ctx.memoriesReady }
      }
      if (route.projectUuid in ctx.projectMemories) {
        return {
          view: { kind: 'memory', scope: 'project', projectUuid: route.projectUuid },
          pending: false,
        }
      }
      return { view: null, pending: !ctx.memoriesReady }
    }
    case 'search':
      return { view: { kind: 'search', query: route.query }, pending: false }
    case 'activity':
      return { view: { kind: 'activity' }, pending: false }
    case 'setup':
      return { view: { kind: 'setup' }, pending: false }
    case 'code-session': {
      const session = findProject(ctx.catalog, route.dir)?.sessions.find(
        (entry) => entry.id === route.id,
      )
      if (session) {
        return {
          view: { kind: 'code-session', session, focusMessageUuid: route.messageUuid },
          pending: false,
        }
      }
      return { view: null, pending: !ctx.catalogReady }
    }
    case 'code-project': {
      const project = findProject(ctx.catalog, route.dir)
      if (project) return { view: { kind: 'code-project', project }, pending: false }
      return { view: null, pending: !ctx.catalogReady }
    }
    case 'code-search':
      return { view: { kind: 'code-search', query: route.query }, pending: false }
    case 'code-prompts':
      return { view: { kind: 'code-prompts' }, pending: false }
    case 'code-setup':
      return { view: { kind: 'code-setup' }, pending: false }
    case 'code-welcome':
      return { view: { kind: 'code-welcome' }, pending: false }
    default:
      return { view: { kind: 'welcome' }, pending: false }
  }
}

function findProject(catalog: Catalog | null, dir: string): CodeProject | undefined {
  return catalog?.projects.find((project) => project.dir === dir)
}

/** One line of the sidebar list, drawn by the sidebar and stepped by the keyboard. */
export type SidebarRow = {
  id: string
  view: View
  title: string
  subtitle: string
  meta: string
  /** Month bucket for the conversation and session lists. Empty elsewhere. */
  group: string
}

/** The id of the row that matches the open view, or null when no row does. */
export function activeRowId(view: View): string | null {
  switch (view.kind) {
    case 'conversation':
      return `c:${view.meta.uuid}`
    case 'project':
      return `p:${view.uuid}`
    case 'memory':
      if (view.scope === 'global') return 'memory:global'
      if (view.scope === 'file') return `memory:file:${view.path}`
      return `memory:${view.projectUuid}`
    case 'code-session':
      return `cc:${view.session.dir}/${view.session.id}`
    case 'code-project':
      return `ccp:${view.project.dir}`
    default:
      return null
  }
}

export type RowContext = {
  index: ConversationMeta[]
  projects: ProjectEntry[]
  projectMemories: Record<string, string>
  hasGlobalMemory: boolean
  memoryFiles: MemoryFile[]
  catalog: Catalog | null
  /** The filter text, trimmed and lowercased. */
  needle: string
}

/** The path a project is known by. The folder name is a fallback, not a path. */
function pathOf(project: CodeProject): string {
  return project.cwd || project.dir
}

/**
 * The date a session is filed under. Some files carry no timestamp in their
 * head or tail, and the last write to the file is the closest honest stand in.
 */
function whenOf(session: CodeSession): string {
  if (session.last) return session.last
  return session.mtime ? new Date(session.mtime).toISOString() : ''
}

/**
 * Every row of the list the sidebar is showing, in the order it shows them.
 * The sidebar draws these and the arrow keys step them, so the two can never
 * disagree about what comes next.
 */
export function sidebarRows(section: Section, ctx: RowContext): SidebarRow[] {
  if (section === 'conversations') {
    const rows = ctx.needle
      ? ctx.index.filter(
          (meta) =>
            meta.name.toLowerCase().includes(ctx.needle) ||
            meta.preview.toLowerCase().includes(ctx.needle) ||
            meta.uuid.startsWith(ctx.needle),
        )
      : ctx.index
    return [...rows]
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((meta) => ({
        id: `c:${meta.uuid}`,
        view: { kind: 'conversation', meta },
        title: meta.name || 'Untitled conversation',
        subtitle: meta.preview,
        meta: `${formatDate(meta.updated_at)} · ${formatCount(meta.messageCount, 'msg', 'msgs')}`,
        group: monthKey(meta.updated_at),
      }))
  }

  if (section === 'projects') {
    const rows = ctx.needle
      ? ctx.projects.filter(({ project }) => project.name.toLowerCase().includes(ctx.needle))
      : ctx.projects
    return rows.map(({ file, project }) => ({
      id: `p:${project.uuid}`,
      view: { kind: 'project', uuid: project.uuid, file },
      title: project.name,
      subtitle: project.description || project.prompt_template?.slice(0, 140) || '',
      meta: `${formatDate(project.created_at)} · ${formatCount(project.docs?.length ?? 0, 'doc')}`,
      group: '',
    }))
  }

  if (section === 'memories') {
    const rows: SidebarRow[] = []
    if (ctx.hasGlobalMemory) {
      rows.push({
        id: 'memory:global',
        view: { kind: 'memory', scope: 'global' },
        title: 'Conversations memory',
        subtitle: 'What Claude remembers across every chat',
        meta: 'memories.json',
        group: '',
      })
    }
    for (const [uuid, body] of Object.entries(ctx.projectMemories)) {
      const name = ctx.projects.find((entry) => entry.project.uuid === uuid)?.project.name ?? uuid
      if (ctx.needle && !name.toLowerCase().includes(ctx.needle)) continue
      rows.push({
        id: `memory:${uuid}`,
        view: { kind: 'memory', scope: 'project', projectUuid: uuid },
        title: name,
        subtitle: body.slice(0, 160),
        meta: `project memory · ${body.length.toLocaleString()} chars`,
        group: '',
      })
    }
    for (const file of ctx.memoryFiles) {
      const title = memoryFileName(file.path)
      if (
        ctx.needle &&
        !title.toLowerCase().includes(ctx.needle) &&
        !file.path.toLowerCase().includes(ctx.needle)
      ) {
        continue
      }
      rows.push({
        id: `memory:file:${file.path}`,
        view: { kind: 'memory', scope: 'file', path: file.path },
        title,
        subtitle: file.content.replace(/^---[\s\S]*?---\s*/, '').slice(0, 160),
        meta: file.path,
        group: memoryFileGroup(file.path),
      })
    }
    return rows
  }

  if (section === 'code-sessions') {
    // Sorted across every project, so the newest work is at the top whichever
    // folder it happened in. The month headings follow from that order.
    const dated: { at: number; row: SidebarRow }[] = []
    for (const project of ctx.catalog?.projects ?? []) {
      const path = pathOf(project)
      for (const session of project.sessions) {
        if (
          ctx.needle &&
          !session.title.toLowerCase().includes(ctx.needle) &&
          !path.toLowerCase().includes(ctx.needle) &&
          !session.id.startsWith(ctx.needle)
        ) {
          continue
        }
        const when = whenOf(session)
        dated.push({
          at: Date.parse(when) || 0,
          row: {
            id: `cc:${session.dir}/${session.id}`,
            view: { kind: 'code-session', session },
            title: session.title || 'Untitled session',
            subtitle: path,
            meta: `${formatDate(when)} · ${formatBytes(session.size)}`,
            group: monthKey(when),
          },
        })
      }
    }
    return dated.sort((a, b) => b.at - a.at).map((entry) => entry.row)
  }

  if (section === 'code-projects') {
    // A folder holding only subfolders yields a project with no session. It is
    // in the catalog so the count is honest, and hidden here so the list is.
    const projects = (ctx.catalog?.projects ?? []).filter((project) => project.sessionCount > 0)
    const rows = ctx.needle
      ? projects.filter((project) => pathOf(project).toLowerCase().includes(ctx.needle))
      : projects
    return [...rows]
      .sort((a, b) => (b.newest ?? '').localeCompare(a.newest ?? ''))
      .map((project) => ({
        id: `ccp:${project.dir}`,
        view: { kind: 'code-project', project },
        title: leafOf(pathOf(project)),
        subtitle: project.cwd || 'No record in this folder carries a path.',
        meta: `${formatDate(project.newest)} · ${formatCount(project.sessionCount, 'session')}`,
        group: '',
      }))
  }

  return []
}

/** Last path segment without `.md`, which is how a memory file is titled. */
export function memoryFileName(path: string): string {
  const last = path.split('/').filter(Boolean).at(-1) ?? path
  return last.replace(/\.md$/i, '')
}

/** First folder in the path, used as a sidebar heading. Root files sit under files. */
export function memoryFileGroup(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts.length > 1 ? parts[0] : 'files'
}

/** The last segment of a path, which is what a folder is called day to day. */
function leafOf(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts.at(-1) ?? path
}
