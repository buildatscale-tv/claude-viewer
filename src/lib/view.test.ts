import { describe, expect, it } from 'vitest'
import {
  SECTIONS_OF_SOURCE,
  activeRowId,
  defaultSection,
  hashOf,
  normalizeHash,
  parseHash,
  resolveView,
  routeOf,
  sectionHasList,
  sectionOf,
  sidebarRows,
  sourceOfRoute,
  sourceOfSection,
  type ResolveContext,
  type Route,
  type RowContext,
} from './view'
import type { Catalog, CodeProject, CodeSession } from './codeTypes'

/**
 * The longest folder name under ~/.claude/projects on the machine this was
 * written on is 127 characters. This one is the same length and the same shape
 * with the paths swapped out, because the real one carries a home folder and
 * client names that have no business in the repository.
 */
const LONG_DIR =
  '-Users-alex-Development-orbit-platform-services-data-worktrees-github-orbit-labs-io-orbit-platform-services-integration-test-15'

const ID = '9f3c1d2e-4b5a-6789-abcd-ef0123456789'
const MSG = '1a2b3c4d-5e6f-7081-9234-56789abcdef0'

function session(over: Partial<CodeSession> = {}): CodeSession {
  return {
    id: ID,
    dir: LONG_DIR,
    size: 4096,
    mtime: Date.parse('2026-08-10T19:00:00.000Z'),
    title: 'Scale the canvas on a phone',
    titleSource: 'ai-title',
    first: '2026-08-10T18:00:00.000Z',
    last: '2026-08-10T19:00:00.000Z',
    gitBranch: 'main',
    version: '2.0.14',
    hasToolResults: false,
    subagentCount: 0,
    ...over,
  }
}

function project(over: Partial<CodeProject> = {}): CodeProject {
  const sessions = over.sessions ?? [session()]
  return {
    dir: LONG_DIR,
    cwd: '/Users/alex/Development/orbit/platform',
    cwdExists: true,
    sessionCount: sessions.length,
    bytes: sessions.reduce((total, entry) => total + entry.size, 0),
    newest: '2026-08-10T19:00:00.000Z',
    ...over,
    sessions,
  }
}

function catalogOf(projects: CodeProject[]): Catalog {
  return { root: '/Users/alex/.claude', projects, hasHistory: true, historySize: 4096 }
}

function resolveContext(over: Partial<ResolveContext> = {}): ResolveContext {
  return {
    index: [],
    indexReady: true,
    projects: [],
    projectsReady: true,
    projectMemories: {},
    hasGlobalMemory: false,
    memoryFiles: [],
    memoriesReady: true,
    catalog: null,
    catalogReady: true,
    ...over,
  }
}

function rowContext(over: Partial<RowContext> = {}): RowContext {
  return {
    index: [],
    projects: [],
    projectMemories: {},
    hasGlobalMemory: false,
    memoryFiles: [],
    catalog: null,
    needle: '',
    ...over,
  }
}

describe('the addresses that already shipped', () => {
  const EXISTING = [
    '#/',
    '#/setup',
    '#/account',
    '#/c/abc-123',
    '#/c/abc-123/m/def-456',
    '#/p/proj-1',
    '#/memory/global',
    '#/memory/proj-1',
    '#/memory/file/%2Fareas%2Fbuild-at-scale.md',
    '#/search?q=canvas%20scale',
  ]

  it.each(EXISTING)('%s still round trips', (hash) => {
    expect(hashOf(parseHash(hash))).toBe(hash)
    expect(normalizeHash(hash)).toBe(hash)
  })

  it('sends an unknown address to the export overview', () => {
    expect(parseHash('#/nonsense/here')).toEqual({ kind: 'welcome' })
    expect(parseHash('')).toEqual({ kind: 'welcome' })
  })

  it('keeps every existing route on the export source', () => {
    for (const hash of EXISTING) expect(sourceOfRoute(parseHash(hash))).toBe('export')
  })

  it('keeps the sections the sidebar already had', () => {
    expect(sectionOf(parseHash('#/c/abc-123'))).toBe('conversations')
    expect(sectionOf(parseHash('#/search?q=x'))).toBe('conversations')
    expect(sectionOf(parseHash('#/p/proj-1'))).toBe('projects')
    expect(sectionOf(parseHash('#/memory/global'))).toBe('memories')
    expect(sectionOf(parseHash('#/memory/file/%2Fprofile.md'))).toBe('memories')
    expect(sectionOf(parseHash('#/account'))).toBe('activity')
    expect(sectionOf(parseHash('#/'))).toBeNull()
  })
})

describe('the Claude Code addresses', () => {
  const ROUTES: Route[] = [
    { kind: 'code-welcome' },
    { kind: 'code-setup' },
    { kind: 'code-prompts' },
    { kind: 'code-session', dir: LONG_DIR, id: ID },
    { kind: 'code-session', dir: LONG_DIR, id: ID, messageUuid: MSG },
    { kind: 'code-project', dir: LONG_DIR },
    { kind: 'code-search', query: 'canvas scale' },
  ]

  it.each(ROUTES)('$kind survives the address bar', (route) => {
    expect(parseHash(hashOf(route))).toEqual(route)
    expect(normalizeHash(hashOf(route))).toBe(hashOf(route))
  })

  it('spells each address the documented way', () => {
    expect(hashOf({ kind: 'code-welcome' })).toBe('#/cc')
    expect(hashOf({ kind: 'code-setup' })).toBe('#/cc/setup')
    expect(hashOf({ kind: 'code-prompts' })).toBe('#/cc/prompts')
    expect(hashOf({ kind: 'code-project', dir: 'proj' })).toBe('#/cc/p/proj')
    expect(hashOf({ kind: 'code-session', dir: 'proj', id: 'abc' })).toBe('#/cc/s/proj/abc')
    expect(hashOf({ kind: 'code-session', dir: 'proj', id: 'abc', messageUuid: 'm1' })).toBe(
      '#/cc/s/proj/abc/m/m1',
    )
    expect(hashOf({ kind: 'code-search', query: 'a b' })).toBe('#/cc/search?q=a%20b')
  })

  it('carries a 127 character folder name through unhurt', () => {
    expect(LONG_DIR).toHaveLength(127)
    const route: Route = { kind: 'code-session', dir: LONG_DIR, id: ID }
    const parsed = parseHash(hashOf(route))
    expect(parsed).toEqual(route)
    // Nothing in the name is decoded. A dash in the folder name is a dash.
    if (parsed.kind === 'code-session') expect(parsed.dir).toBe(LONG_DIR)
  })

  it('carries the folder names that are easy to break', () => {
    // One folder in the archive is named just "-", and a dot is legal too.
    for (const dir of ['-', '-Users-alex--claude-worktrees-swift.lovelace', 'a'.repeat(255)]) {
      expect(parseHash(hashOf({ kind: 'code-project', dir }))).toEqual({
        kind: 'code-project',
        dir,
      })
    }
  })

  it('stays on the Claude Code source when the tail is wrong', () => {
    // Falling back to the export overview would swap the archive under a typo.
    expect(parseHash('#/cc/nonsense')).toEqual({ kind: 'code-welcome' })
    expect(parseHash('#/cc/s/only-a-folder')).toEqual({ kind: 'code-welcome' })
    expect(parseHash('#/cc/search?q=')).toEqual({ kind: 'code-welcome' })
  })

  it('names the source and the section', () => {
    for (const route of ROUTES) expect(sourceOfRoute(route)).toBe('code')
    expect(sectionOf({ kind: 'code-session', dir: 'd', id: 'i' })).toBe('code-sessions')
    expect(sectionOf({ kind: 'code-search', query: 'x' })).toBe('code-sessions')
    expect(sectionOf({ kind: 'code-project', dir: 'd' })).toBe('code-projects')
    expect(sectionOf({ kind: 'code-prompts' })).toBe('code-prompts')
    expect(sectionOf({ kind: 'code-welcome' })).toBeNull()
    expect(sectionOf({ kind: 'code-setup' })).toBeNull()
  })
})

describe('sources and sections', () => {
  it('files every section under one source', () => {
    for (const section of SECTIONS_OF_SOURCE.export) expect(sourceOfSection(section)).toBe('export')
    for (const section of SECTIONS_OF_SOURCE.code) expect(sourceOfSection(section)).toBe('code')
  })

  it('opens each source on a list', () => {
    expect(defaultSection('export')).toBe('conversations')
    expect(defaultSection('code')).toBe('code-sessions')
    expect(sectionHasList(defaultSection('export'))).toBe(true)
    expect(sectionHasList(defaultSection('code'))).toBe(true)
    expect(sectionHasList('activity')).toBe(false)
    expect(sectionHasList('code-prompts')).toBe(false)
  })
})

describe('resolving a Claude Code address', () => {
  const catalog = catalogOf([project()])

  it('finds the session the address names', () => {
    const resolved = resolveView(
      { kind: 'code-session', dir: LONG_DIR, id: ID, messageUuid: MSG },
      resolveContext({ catalog }),
    )
    expect(resolved.pending).toBe(false)
    expect(resolved.view).toEqual({
      kind: 'code-session',
      session: catalog.projects[0].sessions[0],
      focusMessageUuid: MSG,
    })
  })

  it('waits while the catalog is still coming', () => {
    const waiting = resolveView(
      { kind: 'code-session', dir: LONG_DIR, id: ID },
      resolveContext({ catalog: null, catalogReady: false }),
    )
    expect(waiting).toEqual({ view: null, pending: true })
  })

  it('gives up once the catalog is in and the id is not', () => {
    const missing = resolveView(
      { kind: 'code-session', dir: LONG_DIR, id: 'not-here' },
      resolveContext({ catalog }),
    )
    expect(missing).toEqual({ view: null, pending: false })
  })

  it('finds the project folder', () => {
    const resolved = resolveView({ kind: 'code-project', dir: LONG_DIR }, resolveContext({ catalog }))
    expect(resolved.view).toEqual({ kind: 'code-project', project: catalog.projects[0] })
  })

  it('needs no record for the views that hold none', () => {
    for (const route of [
      { kind: 'code-welcome' },
      { kind: 'code-setup' },
      { kind: 'code-prompts' },
      { kind: 'code-search', query: 'x' },
    ] satisfies Route[]) {
      expect(resolveView(route, resolveContext()).view).toEqual(route)
    }
  })

  it('turns a view back into the address it came from', () => {
    const view = resolveView(
      { kind: 'code-session', dir: LONG_DIR, id: ID, messageUuid: MSG },
      resolveContext({ catalog }),
    ).view
    expect(view && routeOf(view)).toEqual({
      kind: 'code-session',
      dir: LONG_DIR,
      id: ID,
      messageUuid: MSG,
    })
  })

  it('marks the open row for the arrow keys', () => {
    expect(activeRowId({ kind: 'code-session', session: session() })).toBe(`cc:${LONG_DIR}/${ID}`)
    expect(activeRowId({ kind: 'code-project', project: project() })).toBe(`ccp:${LONG_DIR}`)
    expect(activeRowId({ kind: 'code-welcome' })).toBeNull()
  })
})

describe('the session list', () => {
  const older = session({ id: 'aaa-older', last: '2026-06-02T10:00:00.000Z' })
  const newer = session({ id: 'bbb-newer', last: '2026-08-10T19:00:00.000Z' })
  const catalog = catalogOf([
    project({ sessions: [older, newer] }),
    project({
      dir: '-Users-alex-Development-orbit-web',
      cwd: '/Users/alex/Development/orbit/web',
      sessions: [
        session({
          id: 'ccc-web',
          dir: '-Users-alex-Development-orbit-web',
          title: 'Drawer stays inert',
          last: '2026-07-04T09:00:00.000Z',
        }),
      ],
    }),
  ])

  it('lists every project newest first', () => {
    const rows = sidebarRows('code-sessions', rowContext({ catalog }))
    expect(rows.map((row) => row.id)).toEqual([
      `cc:${LONG_DIR}/bbb-newer`,
      'cc:-Users-alex-Development-orbit-web/ccc-web',
      `cc:${LONG_DIR}/aaa-older`,
    ])
  })

  it('files each row under its own month', () => {
    const rows = sidebarRows('code-sessions', rowContext({ catalog }))
    for (const row of rows) {
      const at = new Date(row.meta.split(' · ')[0])
      const local = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`
      // The heading is read off the same clock the row's own date is, so no row
      // ever sits under a month its date denies.
      expect(row.group).toBe(local)
    }
  })

  // A moment whose month in UTC is not its month on the wall clock. On a
  // machine running in UTC there is none, and nothing here can go wrong.
  const boundary = ['2026-08-01T00:30:00.000Z', '2026-07-31T23:30:00.000Z'].find(
    (iso) => new Date(iso).getMonth() !== new Date(iso).getUTCMonth(),
  )

  it.skipIf(!boundary)('files a month boundary by the local clock', () => {
    const at = new Date(String(boundary))
    const catalog = catalogOf([project({ sessions: [session({ last: String(boundary) })] })])
    const [row] = sidebarRows('code-sessions', rowContext({ catalog }))
    const pad = (month: number) => String(month + 1).padStart(2, '0')
    expect(row.group).toBe(`${at.getFullYear()}-${pad(at.getMonth())}`)
    // The UTC month is the wrong answer, and the one that shipped once before.
    expect(row.group).not.toBe(`${at.getUTCFullYear()}-${pad(at.getUTCMonth())}`)
  })

  it('falls back to the file date when no record carries a timestamp', () => {
    const undated = catalogOf([
      project({ sessions: [session({ id: 'ddd', first: null, last: null })] }),
    ])
    const [row] = sidebarRows('code-sessions', rowContext({ catalog: undated }))
    expect(row.group).not.toBe('unknown')
    expect(row.meta).not.toBe(' · 4.0 KB')
  })

  it('matches the title, the path, and the start of the id', () => {
    const byTitle = sidebarRows('code-sessions', rowContext({ catalog, needle: 'drawer' }))
    expect(byTitle.map((row) => row.id)).toEqual(['cc:-Users-alex-Development-orbit-web/ccc-web'])

    const byPath = sidebarRows('code-sessions', rowContext({ catalog, needle: '/orbit/web' }))
    expect(byPath).toHaveLength(1)

    const byId = sidebarRows('code-sessions', rowContext({ catalog, needle: 'bbb' }))
    expect(byId.map((row) => row.id)).toEqual([`cc:${LONG_DIR}/bbb-newer`])

    expect(sidebarRows('code-sessions', rowContext({ catalog, needle: 'zzz' }))).toEqual([])
  })

  it('shows the path a session belongs to', () => {
    const [row] = sidebarRows('code-sessions', rowContext({ catalog }))
    expect(row.subtitle).toBe('/Users/alex/Development/orbit/platform')
    expect(row.title).toBe('Scale the canvas on a phone')
  })

  it('names a session that has no title', () => {
    const untitled = catalogOf([
      project({ sessions: [session({ title: '', titleSource: 'none' })] }),
    ])
    const [row] = sidebarRows('code-sessions', rowContext({ catalog: untitled }))
    expect(row.title).toBe('Untitled session')
  })
})

describe('the project list', () => {
  it('hides a folder that holds no session at its top level', () => {
    const catalog = catalogOf([
      project(),
      project({ dir: '-Users-alex-Development-empty', cwd: '', sessions: [], sessionCount: 0 }),
    ])
    const rows = sidebarRows('code-projects', rowContext({ catalog }))
    expect(rows.map((row) => row.id)).toEqual([`ccp:${LONG_DIR}`])
  })

  it('shows the real path and never the folder name decoded', () => {
    const [row] = sidebarRows('code-projects', rowContext({ catalog: catalogOf([project()]) }))
    expect(row.title).toBe('platform')
    expect(row.subtitle).toBe('/Users/alex/Development/orbit/platform')
  })

  it('falls back to the folder name when no record carries a path', () => {
    const catalog = catalogOf([project({ cwd: '', cwdExists: false })])
    const [row] = sidebarRows('code-projects', rowContext({ catalog }))
    expect(row.title).toBe(LONG_DIR)
    expect(row.subtitle).toBe('No record in this folder carries a path.')
  })

  it('filters on the path', () => {
    const catalog = catalogOf([project()])
    expect(sidebarRows('code-projects', rowContext({ catalog, needle: 'orbit' }))).toHaveLength(1)
    expect(sidebarRows('code-projects', rowContext({ catalog, needle: 'saturn' }))).toEqual([])
  })

  it('leaves the prompt tab without a list of its own', () => {
    expect(sidebarRows('code-prompts', rowContext({ catalog: catalogOf([project()]) }))).toEqual([])
  })

  it('draws nothing at all before the catalog arrives', () => {
    expect(sidebarRows('code-sessions', rowContext())).toEqual([])
    expect(sidebarRows('code-projects', rowContext())).toEqual([])
  })
})

describe('memory files', () => {
  const files = [
    { path: '/profile.md', content: 'Name: Alex' },
    { path: '/areas/build-at-scale.md', content: '---\ntags: [work]\n---\nKeep the list small.' },
  ]

  it('round trips a file path that holds slashes', () => {
    const route: Route = { kind: 'memory', scope: 'file', path: '/areas/build-at-scale.md' }
    expect(hashOf(route)).toBe('#/memory/file/%2Fareas%2Fbuild-at-scale.md')
    expect(parseHash(hashOf(route))).toEqual(route)
  })

  it('finds the file the address names', () => {
    const resolved = resolveView(
      { kind: 'memory', scope: 'file', path: '/profile.md' },
      resolveContext({ memoryFiles: files }),
    )
    expect(resolved).toEqual({
      view: { kind: 'memory', scope: 'file', path: '/profile.md' },
      pending: false,
    })
  })

  it('waits while memories are still coming', () => {
    const waiting = resolveView(
      { kind: 'memory', scope: 'file', path: '/profile.md' },
      resolveContext({ memoriesReady: false }),
    )
    expect(waiting).toEqual({ view: null, pending: true })
  })

  it('lists files under the first folder, and a root file under files', () => {
    const rows = sidebarRows('memories', rowContext({ memoryFiles: files }))
    expect(rows.map((row) => [row.title, row.group, row.id])).toEqual([
      ['profile', 'files', 'memory:file:/profile.md'],
      ['build-at-scale', 'areas', 'memory:file:/areas/build-at-scale.md'],
    ])
    expect(rows[1].subtitle).toBe('Keep the list small.')
  })

  it('filters on the title and the path', () => {
    const ctx = rowContext({ memoryFiles: files, needle: 'build' })
    expect(sidebarRows('memories', ctx).map((row) => row.title)).toEqual(['build-at-scale'])
    expect(sidebarRows('memories', rowContext({ memoryFiles: files, needle: 'zzz' }))).toEqual([])
  })
})
