import { formatCount, formatDate, monthKey } from './format'
import type { ConversationMeta, ExportFileInfo, Project } from './types'

/** Which sidebar tab owns the list under the filter field. */
export type Section = 'conversations' | 'projects' | 'memories' | 'activity'

/** What the main pane is showing, holding the record it needs to draw. */
export type View =
  | { kind: 'welcome' }
  | { kind: 'setup' }
  | { kind: 'conversation'; meta: ConversationMeta; focusMessageUuid?: string }
  | { kind: 'project'; uuid: string; file: ExportFileInfo }
  | { kind: 'memory'; scope: 'global' }
  | { kind: 'memory'; scope: 'project'; projectUuid: string }
  | { kind: 'activity' }
  | { kind: 'search'; query: string }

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
  | { kind: 'activity' }
  | { kind: 'search'; query: string }

export type ProjectEntry = { file: ExportFileInfo; project: Project }

const QUERY_KEY = 'q='

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // A hand edited address can hold a lone percent sign, which is not fatal.
    return value
  }
}

/** Reads a location hash. Anything unrecognised becomes the overview. */
export function parseHash(raw: string): Route {
  const body = raw.startsWith('#') ? raw.slice(1) : raw
  const [path, query = ''] = body.split('?')
  const parts = path.split('/').filter(Boolean).map(decode)
  const [head, first, second, third] = parts

  if (!head) return { kind: 'welcome' }
  if (head === 'setup' && parts.length === 1) return { kind: 'setup' }
  if (head === 'account' && parts.length === 1) return { kind: 'activity' }
  if (head === 'c' && first) {
    if (parts.length === 2) return { kind: 'conversation', uuid: first }
    if (parts.length === 4 && second === 'm' && third) {
      return { kind: 'conversation', uuid: first, messageUuid: third }
    }
  }
  if (head === 'p' && first && parts.length === 2) return { kind: 'project', uuid: first }
  if (head === 'memory' && first && parts.length === 2) {
    return first === 'global'
      ? { kind: 'memory', scope: 'global' }
      : { kind: 'memory', scope: 'project', projectUuid: first }
  }
  if (head === 'search' && parts.length === 1) {
    const pair = query.split('&').find((entry) => entry.startsWith(QUERY_KEY))
    const text = pair ? decode(pair.slice(QUERY_KEY.length)) : ''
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
      return route.scope === 'global'
        ? '#/memory/global'
        : `#/memory/${encodeURIComponent(route.projectUuid)}`
    case 'search':
      return `#/search?q=${encodeURIComponent(route.query)}`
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
      return view.scope === 'global'
        ? { kind: 'memory', scope: 'global' }
        : { kind: 'memory', scope: 'project', projectUuid: view.projectUuid }
    case 'search':
      return { kind: 'search', query: view.query }
    case 'activity':
      return { kind: 'activity' }
    case 'setup':
      return { kind: 'setup' }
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
  memoriesReady: boolean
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
    default:
      return { view: { kind: 'welcome' }, pending: false }
  }
}

/** One line of the sidebar list, drawn by the sidebar and stepped by the keyboard. */
export type SidebarRow = {
  id: string
  view: View
  title: string
  subtitle: string
  meta: string
  /** Month bucket for the conversation list. Empty in every other list. */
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
      return view.scope === 'global' ? 'memory:global' : `memory:${view.projectUuid}`
    default:
      return null
  }
}

export type RowContext = {
  index: ConversationMeta[]
  projects: ProjectEntry[]
  projectMemories: Record<string, string>
  hasGlobalMemory: boolean
  /** The filter text, trimmed and lowercased. */
  needle: string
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
    return rows
  }

  return []
}
