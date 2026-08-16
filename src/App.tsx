import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { ActivityView } from '@/components/ActivityView'
import { ConversationView } from '@/components/ConversationView'
import { MemoryView } from '@/components/MemoryView'
import { ProjectView } from '@/components/ProjectView'
import { SearchView } from '@/components/SearchView'
import { SetupView } from '@/components/SetupView'
import { Sidebar } from '@/components/Sidebar'
import { WelcomeView } from '@/components/WelcomeView'
import {
  ConversationReader,
  buildConversationIndex,
  fetchManifest,
  loadLoginHistory,
  loadMemories,
  loadProject,
  loadUsers,
  searchConversations,
  type IndexProgress,
  type SearchHit,
  type SearchProgress,
  type SearchResult,
} from '@/lib/exportData'
import type { ConversationMeta, LoginEvent, Manifest, User } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Menu, Moon, Sun } from 'lucide-react'
import { cacheClear } from '@/lib/idb'
import { useHashRoute } from '@/lib/useHashRoute'
import { useIsMobile } from '@/lib/useIsMobile'
import { cn } from '@/lib/utils'
import {
  activeRowId,
  resolveView,
  routeOf,
  sectionOf,
  sidebarRows,
  type ProjectEntry,
  type Section,
  type View,
} from '@/lib/view'

type SearchState = {
  query: string
  running: boolean
  progress: SearchProgress | null
  result: SearchResult | null
  error: string | null
}

function useDarkMode() {
  const [dark, setDark] = useState(() => {
    const stored = localStorage.getItem('claude-viewer-theme')
    if (stored) return stored === 'dark'
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('claude-viewer-theme', dark ? 'dark' : 'light')
  }, [dark])

  return [dark, () => setDark((value) => !value)] as const
}

export default function App() {
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [index, setIndex] = useState<ConversationMeta[]>([])
  const [indexProgress, setIndexProgress] = useState<IndexProgress | null>(null)
  const [projects, setProjects] = useState<ProjectEntry[]>([])
  const [globalMemory, setGlobalMemory] = useState('')
  const [projectMemories, setProjectMemories] = useState<Record<string, string>>({})
  const [users, setUsers] = useState<User[]>([])
  const [logins, setLogins] = useState<LoginEvent[]>([])
  // A pasted address names records that are still loading. These say when a
  // miss is final, so an unknown id falls back instead of waiting forever.
  const [indexReady, setIndexReady] = useState(false)
  const [projectsReady, setProjectsReady] = useState(false)
  const [memoriesReady, setMemoriesReady] = useState(false)

  const { route, hash, navigate } = useHashRoute()
  const [section, setSection] = useState<Section>(() => sectionOf(route) ?? 'conversations')
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState<SearchState | null>(null)
  const searchAbort = useRef<AbortController | null>(null)
  const [dark, toggleDark] = useDarkMode()
  // Bumped by the setup screen, which reruns the load against the new folder.
  const [bootCount, setBootCount] = useState(0)
  const isMobile = useIsMobile()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const filterRef = useRef<HTMLInputElement>(null)
  // Bumped by the "/" shortcut. An effect does the focusing, so the drawer has
  // opened and dropped its inert attribute before the field is asked for focus.
  const [focusFilterTick, setFocusFilterTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    setIndexReady(false)
    setProjectsReady(false)
    setMemoriesReady(false)

    fetchManifest().then(
      async (loaded) => {
        if (cancelled) return
        setManifest(loaded)
        if (!loaded.configured) return

        loadMemories().then(
          (memories) => {
            if (cancelled) return
            setGlobalMemory(memories[0]?.conversations_memory ?? '')
            setProjectMemories(memories[0]?.project_memories ?? {})
            setMemoriesReady(true)
          },
          () => !cancelled && setMemoriesReady(true),
        )

        loadUsers().then((loadedUsers) => !cancelled && setUsers(loadedUsers), noop)
        loadLoginHistory().then(
          (history) => !cancelled && setLogins(history.login_events ?? []),
          noop,
        )

        Promise.all(
          (loaded.projects ?? []).map(async (file) => ({
            file,
            project: await loadProject(file.name),
          })),
        ).then(
          (loadedProjects) => {
            if (cancelled) return
            loadedProjects.sort((a, b) => a.project.name.localeCompare(b.project.name))
            setProjects(loadedProjects)
            setProjectsReady(true)
          },
          () => !cancelled && setProjectsReady(true),
        )

        const conversationsFile = loaded.files?.conversations
        if (!conversationsFile) {
          setBootError('conversations.json is not in the export directory.')
          setIndexReady(true)
          return
        }
        try {
          const built = await buildConversationIndex(conversationsFile, (progress) => {
            if (!cancelled) setIndexProgress(progress)
          })
          if (cancelled) return
          setIndex(built)
          setIndexReady(true)
        } catch (error) {
          if (cancelled) return
          setBootError(String(error))
          setIndexReady(true)
        }
      },
      (error) => {
        if (cancelled) return
        setBootError(String(error))
        setIndexReady(true)
        setProjectsReady(true)
        setMemoriesReady(true)
      },
    )

    return () => {
      cancelled = true
    }
  }, [bootCount])

  const reader = useMemo(() => new ConversationReader('conversations.json'), [])
  const conversationsPath = manifest?.files?.conversations?.path ?? 'conversations.json'
  const memoriesPath = manifest?.files?.memories?.path ?? 'memories.json'
  const hasGlobalMemory = Boolean(globalMemory)

  const resolved = useMemo(
    () =>
      resolveView(route, {
        index,
        indexReady,
        projects,
        projectsReady,
        projectMemories,
        hasGlobalMemory,
        memoriesReady,
      }),
    [route, index, indexReady, projects, projectsReady, projectMemories, hasGlobalMemory, memoriesReady],
  )
  const view = useMemo<View>(() => resolved.view ?? { kind: 'welcome' }, [resolved])
  /** The address names a record whose file is still being read. */
  const opening = !resolved.view && resolved.pending

  // An id that no record carries is not worth an error page. Rewrite the
  // address to the overview, so back does not land on the dead one again.
  useEffect(() => {
    if (resolved.view || resolved.pending) return
    navigate({ kind: 'welcome' }, true)
  }, [resolved, navigate])

  // A restored address decides which list the sidebar shows. This watches the
  // route alone, so picking a tab by hand is not undone on the next render.
  useEffect(() => {
    const next = sectionOf(route)
    if (next) setSection(next)
  }, [route])

  // Words typed for one section would silently empty the next one.
  useEffect(() => {
    setFilter('')
  }, [section])

  useEffect(() => {
    if (manifest && !manifest.configured && route.kind !== 'setup') {
      navigate({ kind: 'setup' }, true)
    }
  }, [manifest, route.kind, navigate])

  const rows = useMemo(
    () =>
      sidebarRows(section, {
        index,
        projects,
        projectMemories,
        hasGlobalMemory,
        needle: filter.trim().toLowerCase(),
      }),
    [section, index, projects, projectMemories, hasGlobalMemory, filter],
  )

  const go = useCallback(
    (next: View, replace = false) => navigate(routeOf(next), replace),
    [navigate],
  )

  const startSearch = useCallback(
    (query: string) => {
      const file = manifest?.files?.conversations
      if (!file || !index.length) return
      searchAbort.current?.abort()
      const controller = new AbortController()
      searchAbort.current = controller

      setSearch({ query, running: true, progress: null, result: null, error: null })

      searchConversations(
        file,
        index,
        query,
        (progress) => {
          if (!controller.signal.aborted) {
            setSearch((state) => (state?.query === query ? { ...state, progress } : state))
          }
        },
        controller.signal,
      ).then(
        (result) => {
          if (controller.signal.aborted) return
          setSearch((state) => (state?.query === query ? { ...state, running: false, result } : state))
        },
        (error) => {
          if (controller.signal.aborted) return
          setSearch((state) =>
            state?.query === query ? { ...state, running: false, error: String(error) } : state,
          )
        },
      )
    },
    [index, manifest],
  )

  // The last result stays in state under its query. Coming back to the address
  // of a search that already ran shows it again and reads no bytes. The file is
  // 116 MB, so running it twice for the same words is minutes wasted.
  useEffect(() => {
    if (route.kind !== 'search') return
    if (search?.query === route.query) return
    startSearch(route.query)
  }, [route, search, startSearch])

  // A new selection starts at the top. A search hit scrolls itself into place
  // afterwards, once the conversation it belongs to has loaded.
  const mainRef = useRef<HTMLElement>(null)
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [hash])

  const openHit = useCallback(
    (hit: SearchHit) => {
      go({
        kind: 'conversation',
        meta: hit.meta,
        focusMessageUuid: hit.field === 'message' ? hit.messageUuid : undefined,
      })
    },
    [go],
  )

  // On a phone the sidebar is a drawer over the content, so choosing something
  // closes it. On a wide screen it stays where it is.
  const selectView = useCallback(
    (next: View) => {
      go(next)
      if (isMobile) setDrawerOpen(false)
    },
    [go, isMobile],
  )

  useEffect(() => {
    if (!isMobile) setDrawerOpen(false)
  }, [isMobile])

  useEffect(() => {
    if (!focusFilterTick) return
    filterRef.current?.focus()
    filterRef.current?.select()
  }, [focusFilterTick])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey) return
      if (isTypingTarget(event.target)) return

      if (event.key === '/') {
        event.preventDefault()
        // The account tab has no filter field, so move to one that has.
        if (section === 'activity') setSection('conversations')
        if (isMobile) setDrawerOpen(true)
        setFocusFilterTick((tick) => tick + 1)
        return
      }

      if (event.key === 'Escape') {
        if (drawerOpen) setDrawerOpen(false)
        else if (filter) setFilter('')
        return
      }

      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      if (!rows.length) return
      event.preventDefault()
      const current = activeRowId(view)
      const at = current ? rows.findIndex((row) => row.id === current) : -1
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = at < 0 ? (step > 0 ? 0 : rows.length - 1) : at + step
      if (next < 0 || next >= rows.length) return
      // Not selectView, or a phone would shut the drawer under the arrow keys.
      go(rows[next].view)
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen, filter, go, isMobile, rows, section, view])

  const configured = manifest?.configured !== false

  if (!configured || view.kind === 'setup') {
    return (
      <div className="h-dvh overflow-y-auto bg-background text-foreground">
        <SetupView
          manifest={manifest}
          onConfigured={() => {
            // The new folder means a new index, so start the load again.
            setIndex([])
            setIndexProgress(null)
            setProjects([])
            setBootError(null)
            setBootCount((count) => count + 1)
            navigate({ kind: 'welcome' }, true)
          }}
        />
        <Toaster position="bottom-right" />
      </div>
    )
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      {drawerOpen ? (
        <button
          type="button"
          aria-label="Close the menu"
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
        />
      ) : null}

      <Sidebar
        manifest={manifest}
        section={section}
        onSection={setSection}
        index={index}
        indexProgress={indexProgress}
        projects={projects}
        projectMemories={projectMemories}
        hasGlobalMemory={hasGlobalMemory}
        rows={rows}
        filter={filter}
        onFilter={setFilter}
        filterRef={filterRef}
        view={view}
        onView={selectView}
        onDeepSearch={(query) => {
          navigate({ kind: 'search', query })
          if (isMobile) setDrawerOpen(false)
        }}
        onRebuildIndex={() => {
          cacheClear().then(() => location.reload())
        }}
        onChangeFolder={() => selectView({ kind: 'setup' })}
        dark={dark}
        onToggleDark={toggleDark}
        onClose={isMobile ? () => setDrawerOpen(false) : undefined}
        // Off screen and closed, the drawer must not take a Tab stop.
        inert={isMobile && !drawerOpen}
        className={cn(
          'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[88vw] max-md:max-w-[21rem] max-md:shadow-xl max-md:transition-transform max-md:duration-200',
          !drawerOpen && 'max-md:-translate-x-full',
        )}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-2 py-2 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open the menu"
          >
            <Menu />
          </Button>
          <p className="min-w-0 flex-1 truncate text-sm font-medium">{titleOf(view, projects)}</p>
          <Button variant="ghost" size="icon" onClick={toggleDark} aria-label="Toggle theme">
            {dark ? <Sun /> : <Moon />}
          </Button>
        </header>

        <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto">
        {bootError ? (
          <div className="mx-auto w-full max-w-3xl px-6 py-10">
            <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-5 text-sm">
              <p className="font-medium text-destructive">The export could not be read.</p>
              <p className="mt-2 text-muted-foreground">{bootError}</p>
              <p className="mt-2 text-muted-foreground">
                Start the viewer with <code className="font-mono">npm run dev</code> from the viewer
                folder, or <code className="font-mono">npm start</code> after a build. The data files
                are served from the folder above the viewer.
              </p>
            </div>
          </div>
        ) : null}

        {!bootError && opening ? (
          <p className="px-6 py-10 text-sm text-muted-foreground">Opening the linked view…</p>
        ) : null}

        {!bootError && !opening && view.kind === 'welcome' ? (
          <WelcomeView
            manifest={manifest}
            conversationCount={index.length}
            projectCount={projects.length}
            memoryCount={Object.keys(projectMemories).length + (hasGlobalMemory ? 1 : 0)}
            loginCount={logins.length}
            onGo={(next) => {
              setSection(next)
              if (next === 'activity') go({ kind: 'activity' })
            }}
          />
        ) : null}

        {view.kind === 'conversation' ? (
          <ConversationView
            key={view.meta.uuid + (view.focusMessageUuid ?? '')}
            meta={view.meta}
            reader={reader}
            path={conversationsPath}
            focusMessageUuid={view.focusMessageUuid}
          />
        ) : null}

        {view.kind === 'project' ? (
          <ProjectView
            key={view.file.name}
            file={view.file}
            memory={projectMemories[view.uuid]}
            memoryPath={memoriesPath}
            onSearchConversations={(query) => navigate({ kind: 'search', query })}
          />
        ) : null}

        {view.kind === 'memory' && view.scope === 'global' ? (
          <MemoryView
            path={memoriesPath}
            title="Conversations memory"
            subtitle="Carried across every chat outside a project"
            body={globalMemory}
            tokens={[0, 'conversations_memory']}
            label="conversations memory"
          />
        ) : null}

        {view.kind === 'memory' && view.scope === 'project' ? (
          <MemoryView
            path={memoriesPath}
            title={
              projects.find((entry) => entry.project.uuid === view.projectUuid)?.project.name ??
              view.projectUuid
            }
            subtitle="Project memory"
            body={projectMemories[view.projectUuid] ?? ''}
            tokens={[0, 'project_memories', view.projectUuid]}
            label={`memory of project ${view.projectUuid}`}
          />
        ) : null}

        {view.kind === 'activity' ? (
          <ActivityView
            users={users}
            usersFile={manifest?.files?.users ?? null}
            events={logins}
            loginFile={manifest?.files?.login_history ?? null}
          />
        ) : null}

        {view.kind === 'search' ? (
          search && search.query === view.query ? (
            <SearchView
              query={search.query}
              path={conversationsPath}
              running={search.running}
              progress={search.progress}
              result={search.result}
              error={search.error}
              onOpen={openHit}
            />
          ) : (
            <p className="px-6 py-10 text-sm text-muted-foreground">
              Waiting for the conversation index…
            </p>
          )
        ) : null}
        </main>
      </div>

      <Toaster position="bottom-right" />
    </div>
  )
}

/** True where a key press belongs to whatever the user is typing into. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/** Title for the bar that replaces the sidebar on a narrow screen. */
function titleOf(view: View, projects: ProjectEntry[]): string {
  switch (view.kind) {
    case 'conversation':
      return view.meta.name || 'Untitled conversation'
    case 'project':
      return projects.find((entry) => entry.project.uuid === view.uuid)?.project.name ?? 'Project'
    case 'memory':
      return view.scope === 'global'
        ? 'Conversations memory'
        : (projects.find((entry) => entry.project.uuid === view.projectUuid)?.project.name ??
          'Project memory')
    case 'activity':
      return 'Account and activity'
    case 'search':
      return `Search: ${view.query}`
    default:
      return 'Claude export'
  }
}

function noop() {}
