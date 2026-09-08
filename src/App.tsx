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
import { CodeProjectView } from '@/components/code/CodeProjectView'
import { CodeSearchView } from '@/components/code/CodeSearchView'
import { CodeSetupView } from '@/components/code/CodeSetupView'
import { CodeWelcomeView } from '@/components/code/CodeWelcomeView'
import { PromptsView } from '@/components/code/PromptsView'
import { SessionView } from '@/components/code/SessionView'
import {
  ConversationReader,
  buildConversationIndex,
  fetchManifest,
  loadLoginHistory,
  loadMemories,
  loadProject,
  loadUsers,
  memoryPointerTokens,
  normalizeMemories,
  searchConversations,
  type IndexProgress,
  type SearchHit,
  type SearchProgress,
  type SearchResult,
} from '@/lib/exportData'
import { SessionReader, fetchCatalog, searchSessions } from '@/lib/codeData'
import type {
  Catalog,
  CodeSearchDone,
  CodeSearchHit,
  CodeSearchProgress,
  CodeSession,
} from '@/lib/codeTypes'
import type { ConversationMeta, LoginEvent, Manifest, MemoryFile, User } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Menu, Moon, Sun } from 'lucide-react'
import { cacheClear } from '@/lib/idb'
import { useHashRoute } from '@/lib/useHashRoute'
import { useIsMobile } from '@/lib/useIsMobile'
import { cn } from '@/lib/utils'
import {
  activeRowId,
  defaultSection,
  memoryFileName,
  resolveView,
  routeOf,
  sectionHasList,
  sectionOf,
  sidebarRows,
  sourceOfRoute,
  sourceOfSection,
  type ProjectEntry,
  type Section,
  type Source,
  type View,
} from '@/lib/view'

type SearchState = {
  query: string
  running: boolean
  progress: SearchProgress | null
  result: SearchResult | null
  error: string | null
}

/** The same shape for the Claude Code side, where hits arrive one at a time. */
type CodeSearchState = {
  query: string
  running: boolean
  progress: CodeSearchProgress | null
  hits: CodeSearchHit[]
  done: CodeSearchDone | null
  error: string | null
}

const SOURCE_KEY = 'claude-viewer-source'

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
  const [memoryFiles, setMemoryFiles] = useState<MemoryFile[]>([])
  const [memoriesWrapped, setMemoriesWrapped] = useState(true)
  const [users, setUsers] = useState<User[]>([])
  const [logins, setLogins] = useState<LoginEvent[]>([])
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  // A pasted address names records that are still loading. These say when a
  // miss is final, so an unknown id falls back instead of waiting forever.
  const [indexReady, setIndexReady] = useState(false)
  const [projectsReady, setProjectsReady] = useState(false)
  const [memoriesReady, setMemoriesReady] = useState(false)
  const [catalogReady, setCatalogReady] = useState(false)

  const { route, hash, navigate } = useHashRoute()
  const source: Source = sourceOfRoute(route)
  const [section, setSection] = useState<Section>(() => sectionOf(route) ?? defaultSection(source))
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState<SearchState | null>(null)
  const [codeSearch, setCodeSearch] = useState<CodeSearchState | null>(null)
  // One in flight search across both sources. Leaving the other running would
  // read gigabytes for a set of results nobody is waiting on.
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
    setCatalogReady(false)

    fetchManifest().then(
      async (loaded) => {
        if (cancelled) return
        setManifest(loaded)

        // The two sources are independent. Either can be missing, and a failure
        // in one must leave the other readable.
        if (loaded.codeSessions?.configured) {
          fetchCatalog().then(
            (built) => {
              if (cancelled) return
              setCatalog(built)
              setCatalogReady(true)
            },
            (error) => {
              if (cancelled) return
              setCodeError(String(error))
              setCatalogReady(true)
            },
          )
        } else {
          setCatalogReady(true)
        }

        if (!loaded.configured) return

        loadMemories().then(
          (memories) => {
            if (cancelled) return
            const normalized = normalizeMemories(memories)
            setGlobalMemory(normalized.conversations_memory)
            setProjectMemories(normalized.project_memories)
            setMemoryFiles(normalized.memory_files)
            setMemoriesWrapped(normalized.wrapped)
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
        setCatalogReady(true)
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
  const codeManifest = manifest?.codeSessions ?? null
  const codeRoot = codeManifest?.root ?? ''

  const resolved = useMemo(
    () =>
      resolveView(route, {
        index,
        indexReady,
        projects,
        projectsReady,
        projectMemories,
        hasGlobalMemory,
        memoryFiles,
        memoriesReady,
        catalog,
        catalogReady,
      }),
    [
      route,
      index,
      indexReady,
      projects,
      projectsReady,
      projectMemories,
      hasGlobalMemory,
      memoryFiles,
      memoriesReady,
      catalog,
      catalogReady,
    ],
  )
  const view = useMemo<View>(() => resolved.view ?? { kind: 'welcome' }, [resolved])
  /** The address names a record whose file is still being read. */
  const opening = !resolved.view && resolved.pending

  // One reader per session, because each session is its own file. The export
  // side keeps a single reader instead, since it reads one file for every chat.
  const openSession = view.kind === 'code-session' ? view.session : null
  const sessionReader = useMemo(
    () => (openSession ? new SessionReader(openSession) : null),
    [openSession],
  )

  // An id that no record carries is not worth an error page. Rewrite the
  // address to the overview of the source it named, so back does not land on
  // the dead one again and the archive under the reader does not change.
  useEffect(() => {
    if (resolved.view || resolved.pending) return
    navigate(sourceOfRoute(route) === 'code' ? { kind: 'code-welcome' } : { kind: 'welcome' }, true)
  }, [resolved, route, navigate])

  // A restored address decides which list the sidebar shows. This watches the
  // route alone, so picking a tab by hand is not undone on the next render. An
  // address with no list of its own keeps the open tab, unless that tab belongs
  // to the other archive.
  useEffect(() => {
    const next = sectionOf(route)
    setSection((current) => {
      if (next) return next
      const wanted = sourceOfRoute(route)
      return sourceOfSection(current) === wanted ? current : defaultSection(wanted)
    })
  }, [route])

  // Words typed for one section, or one source, would silently empty the next.
  useEffect(() => {
    setFilter('')
  }, [section, source])

  // Read once, before the effect below writes this visit's own source over it.
  const [remembered] = useState(() => localStorage.getItem(SOURCE_KEY))

  // The last archive opened, so a bare address lands where you left off.
  useEffect(() => {
    localStorage.setItem(SOURCE_KEY, source)
  }, [source])

  // Runs once, when the manifest names what is configured. A stored source only
  // decides where the bare overview lands, and one configured source decides it
  // outright. An address that names a source has already won by now.
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || !manifest) return
    restored.current = true
    if (route.kind !== 'welcome') return
    const codeOnly = manifest.codeSessions?.configured === true && !manifest.configured
    const wanted = remembered === 'code' && manifest.codeSessions?.configured === true
    if (codeOnly || wanted) navigate({ kind: 'code-welcome' }, true)
  }, [manifest, remembered, route.kind, navigate])

  useEffect(() => {
    if (!manifest || manifest.configured || manifest.codeSessions?.configured) return
    if (route.kind !== 'setup' && route.kind !== 'code-setup') navigate({ kind: 'setup' }, true)
  }, [manifest, route.kind, navigate])

  const rows = useMemo(
    () =>
      sidebarRows(section, {
        index,
        projects,
        projectMemories,
        hasGlobalMemory,
        memoryFiles,
        catalog,
        needle: filter.trim().toLowerCase(),
      }),
    [section, index, projects, projectMemories, hasGlobalMemory, memoryFiles, catalog, filter],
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

  const startCodeSearch = useCallback((query: string) => {
    searchAbort.current?.abort()
    const controller = new AbortController()
    searchAbort.current = controller

    setCodeSearch({ query, running: true, progress: null, hits: [], done: null, error: null })

    searchSessions(
      query,
      {
        onProgress: (progress) =>
          setCodeSearch((state) => (state?.query === query ? { ...state, progress } : state)),
        onHit: (hit) =>
          setCodeSearch((state) =>
            state?.query === query ? { ...state, hits: [...state.hits, hit] } : state,
          ),
      },
      { signal: controller.signal },
    ).then(
      (result) => {
        if (controller.signal.aborted) return
        setCodeSearch((state) =>
          state?.query === query
            ? { ...state, running: false, hits: result.hits, done: result.done }
            : state,
        )
      },
      (error) => {
        if (controller.signal.aborted) return
        setCodeSearch((state) =>
          state?.query === query ? { ...state, running: false, error: String(error) } : state,
        )
      },
    )
  }, [])

  // The last result stays in state under its query. Coming back to the address
  // of a search that already ran shows it again and reads no bytes. The file is
  // 116 MB, so running it twice for the same words is minutes wasted.
  useEffect(() => {
    if (route.kind !== 'search') return
    if (search?.query === route.query) return
    startSearch(route.query)
  }, [route, search, startSearch])

  // The same bargain on the Claude Code side, where a full pass reads 2.0 GB.
  useEffect(() => {
    if (route.kind !== 'code-search') return
    if (codeSearch?.query === route.query) return
    startCodeSearch(route.query)
  }, [route, codeSearch, startCodeSearch])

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

  const openCodeHit = useCallback(
    (hit: CodeSearchHit) => {
      // The hit carries the ids, and the record behind them is in the catalog,
      // so the address is enough and resolveView finds the session.
      //
      // A hit from a subagent transcript names a record in that file, not in
      // the session, so asking the session to focus it would scroll to nothing.
      // Open the session and leave the focus off until the transcript views
      // land. Only a search run with subagents=1 can produce one.
      navigate({
        kind: 'code-session',
        dir: hit.dir,
        id: hit.id,
        messageUuid: hit.agent ? undefined : hit.uuid,
      })
    },
    [navigate],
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
        // A tab whose content is the main pane has no filter field, so move to
        // one that has, staying inside the archive that is open.
        if (!sectionHasList(section)) setSection(defaultSection(source))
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
  }, [drawerOpen, filter, go, isMobile, rows, section, source, view])

  const configured = manifest?.configured !== false
  const codeConfigured = codeManifest?.configured === true

  if (view.kind === 'code-setup') {
    return (
      <div className="h-dvh overflow-y-auto bg-background text-foreground">
        <CodeSetupView
          manifest={manifest}
          onConfigured={() => {
            // The new folder means a new catalog, so start the load again.
            setCatalog(null)
            setCodeError(null)
            setBootCount((count) => count + 1)
            navigate({ kind: 'code-welcome' }, true)
          }}
        />
        <Toaster position="bottom-right" />
      </div>
    )
  }

  // Neither archive is set, so there is nothing to put a sidebar beside.
  if ((!configured && !codeConfigured) || view.kind === 'setup') {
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
        source={source}
        onSource={(next) => {
          navigate(next === 'code' ? { kind: 'code-welcome' } : { kind: 'welcome' })
          setSection(defaultSection(next))
          if (isMobile) setDrawerOpen(false)
        }}
        codeManifest={codeManifest}
        catalog={catalog}
        section={section}
        onSection={setSection}
        index={index}
        indexProgress={indexProgress}
        projects={projects}
        projectMemories={projectMemories}
        hasGlobalMemory={hasGlobalMemory}
        memoryFiles={memoryFiles}
        rows={rows}
        filter={filter}
        onFilter={setFilter}
        filterRef={filterRef}
        view={view}
        onView={selectView}
        onDeepSearch={(query) => {
          navigate(source === 'code' ? { kind: 'code-search', query } : { kind: 'search', query })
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
          {/* The title doubles as the way back to the top. A session runs to
              thousands of lines on a phone, and the bar is the one thing on
              screen at every scroll position. A button rather than a tap
              handler on the text, so the keyboard reaches it too. */}
          <button
            type="button"
            onClick={() => mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            className="min-w-0 flex-1 truncate text-start text-sm font-medium"
            title="Scroll to the top"
          >
            {titleOf(view, projects)}
          </button>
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
            memoryCount={
              Object.keys(projectMemories).length +
              (hasGlobalMemory ? 1 : 0) +
              memoryFiles.length
            }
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
            memoryWrapped={memoriesWrapped}
            onSearchConversations={(query) => navigate({ kind: 'search', query })}
          />
        ) : null}

        {view.kind === 'memory' && view.scope === 'global' ? (
          <MemoryView
            path={memoriesPath}
            title="Conversations memory"
            subtitle="Carried across every chat outside a project"
            body={globalMemory}
            tokens={memoryPointerTokens(memoriesWrapped, 'conversations_memory')}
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
            tokens={memoryPointerTokens(memoriesWrapped, 'project_memories', view.projectUuid)}
            label={`memory of project ${view.projectUuid}`}
          />
        ) : null}

        {view.kind === 'memory' && view.scope === 'file' ? (
          <MemoryView
            path={memoriesPath}
            title={memoryFileName(view.path)}
            subtitle={view.path}
            body={memoryFiles.find((file) => file.path === view.path)?.content ?? ''}
            tokens={memoryPointerTokens(
              memoriesWrapped,
              'memory_files',
              memoryFiles.findIndex((file) => file.path === view.path),
            )}
            label={`memory file ${view.path}`}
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

        {codeError && source === 'code' ? (
          <div className="mx-auto w-full max-w-3xl px-6 py-10">
            <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-5 text-sm">
              <p className="font-medium text-destructive">The sessions could not be read.</p>
              <p className="mt-2 text-muted-foreground">{codeError}</p>
              <p className="mt-2 text-muted-foreground">
                The folder is <code className="font-mono">{codeRoot || 'not set'}</code>. It has to
                hold a <code className="font-mono">projects</code> folder.
              </p>
            </div>
          </div>
        ) : null}

        {!codeError && !opening && view.kind === 'code-welcome' ? (
          <CodeWelcomeView
            catalog={catalog}
            root={codeRoot}
            platform={codeManifest?.platform ?? ''}
            source={codeManifest?.source}
            onGo={(next) => {
              setSection(next)
              if (next === 'code-prompts') go({ kind: 'code-prompts' })
            }}
          />
        ) : null}

        {view.kind === 'code-session' && sessionReader ? (
          <SessionView
            key={`${view.session.dir}/${view.session.id}${view.focusMessageUuid ?? ''}`}
            session={view.session}
            reader={sessionReader}
            path={sessionPathOf(codeRoot, view.session)}
            focusMessageUuid={view.focusMessageUuid}
          />
        ) : null}

        {view.kind === 'code-project' ? (
          <CodeProjectView
            key={view.project.dir}
            project={view.project}
            onOpen={(session) => go({ kind: 'code-session', session })}
            onSearch={(query) => navigate({ kind: 'code-search', query })}
          />
        ) : null}

        {view.kind === 'code-prompts' ? (
          <PromptsView onSearch={(query) => navigate({ kind: 'code-search', query })} />
        ) : null}

        {view.kind === 'code-search' ? (
          <CodeSearchView
            query={view.query}
            running={codeSearch?.query === view.query ? codeSearch.running : true}
            progress={codeSearch?.query === view.query ? codeSearch.progress : null}
            hits={codeSearch?.query === view.query ? codeSearch.hits : []}
            done={codeSearch?.query === view.query ? codeSearch.done : null}
            error={codeSearch?.query === view.query ? codeSearch.error : null}
            onOpen={openCodeHit}
          />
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
      if (view.scope === 'global') return 'Conversations memory'
      if (view.scope === 'file') return memoryFileName(view.path)
      return (
        projects.find((entry) => entry.project.uuid === view.projectUuid)?.project.name ??
        'Project memory'
      )
    case 'activity':
      return 'Account and activity'
    case 'search':
      return `Search: ${view.query}`
    case 'code-session':
      return view.session.title || 'Untitled session'
    case 'code-project':
      return view.project.cwd || view.project.dir
    case 'code-prompts':
      return 'Prompt history'
    case 'code-search':
      return `Search sessions: ${view.query}`
    case 'code-setup':
      return 'Claude Code folder'
    case 'code-welcome':
      return 'Claude Code'
    default:
      return 'Claude export'
  }
}

/** Where the session sits on disk, for the header and for a copied reference. */
function sessionPathOf(root: string, session: CodeSession): string {
  const file = `projects/${session.dir}/${session.id}.jsonl`
  return root ? `${root.replace(/\/$/, '')}/${file}` : file
}

function noop() {}
