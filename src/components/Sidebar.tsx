import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Brain,
  Cloud,
  FolderCode,
  FolderOpen,
  FolderSearch,
  History,
  MessagesSquare,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  SquareTerminal,
  Sun,
  Text,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBytes, formatCount, monthLabel } from '@/lib/format'
import type { IndexProgress } from '@/lib/exportData'
import type { Catalog, CodeManifest } from '@/lib/codeTypes'
import type { ConversationMeta, ExportFileInfo, Manifest, MemoryFile, Project } from '@/lib/types'
import { cn } from '@/lib/utils'
import {
  SECTIONS_OF_SOURCE,
  activeRowId,
  sectionHasList,
  type Section,
  type SidebarRow,
  type Source,
  type View,
} from '@/lib/view'

export type { Section } from '@/lib/view'

const SECTION_META: Record<Section, { label: string; icon: React.ElementType }> = {
  conversations: { label: 'Conversations', icon: MessagesSquare },
  projects: { label: 'Projects', icon: FolderOpen },
  memories: { label: 'Memories', icon: Brain },
  activity: { label: 'Account', icon: ShieldCheck },
  'code-sessions': { label: 'Sessions', icon: MessagesSquare },
  'code-projects': { label: 'Folders', icon: FolderCode },
  'code-prompts': { label: 'Prompts', icon: History },
}

const SOURCE_META: Record<Source, { label: string; icon: React.ElementType }> = {
  export: { label: 'claude.ai', icon: Cloud },
  code: { label: 'Claude Code', icon: SquareTerminal },
}

const PAGE = 120

const NOUNS: Record<Section, string> = {
  conversations: 'conversation',
  projects: 'project',
  memories: 'memory',
  activity: 'file',
  'code-sessions': 'session',
  'code-projects': 'folder',
  'code-prompts': 'prompt',
}

const PLACEHOLDERS: Record<Section, string> = {
  conversations: 'Filter titles and openers',
  projects: 'Filter names',
  memories: 'Filter names',
  activity: '',
  'code-sessions': 'Filter titles and paths',
  'code-projects': 'Filter paths',
  'code-prompts': '',
}

type Props = {
  manifest: Manifest | null
  /** Which archive is open. Every list below belongs to this one. */
  source: Source
  onSource: (source: Source) => void
  /** Null when the server serves no Claude Code sessions at all. */
  codeManifest: CodeManifest | null
  catalog: Catalog | null
  section: Section
  onSection: (section: Section) => void
  index: ConversationMeta[]
  indexProgress: IndexProgress | null
  projects: { file: ExportFileInfo; project: Project }[]
  projectMemories: Record<string, string>
  hasGlobalMemory: boolean
  memoryFiles: MemoryFile[]
  /** The list under the filter field, built in one place so keys agree. */
  rows: SidebarRow[]
  filter: string
  onFilter: (filter: string) => void
  /** Focused by the "/" shortcut, which the shell owns. */
  filterRef: React.RefObject<HTMLInputElement | null>
  view: View
  onView: (view: View) => void
  onDeepSearch: (query: string) => void
  onRebuildIndex: () => void
  onChangeFolder: () => void
  dark: boolean
  onToggleDark: () => void
  /** Positioning from the shell, which makes this a drawer on a phone. */
  className?: string
  /** Set on a narrow screen, where the drawer has its own close control. */
  onClose?: () => void
  /** True while the drawer sits off screen, so Tab cannot reach it. */
  inert?: boolean
}

export function Sidebar({
  manifest,
  source,
  onSource,
  codeManifest,
  catalog,
  section,
  onSection,
  index,
  indexProgress,
  projects,
  projectMemories,
  hasGlobalMemory,
  memoryFiles,
  rows,
  filter,
  onFilter,
  filterRef,
  view,
  onView,
  onDeepSearch,
  onRebuildIndex,
  onChangeFolder,
  dark,
  onToggleDark,
  className,
  onClose,
  inert,
}: Props) {
  const [visible, setVisible] = useState(PAGE)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setVisible(PAGE)
    listRef.current?.scrollTo({ top: 0 })
  }, [filter, section])

  const activeId = activeRowId(view)
  const activeIndex = activeId ? rows.findIndex((row) => row.id === activeId) : -1

  // The arrow keys can step past the page limit, so the page grows to hold the
  // open row rather than dropping it out of the list.
  const shown =
    activeIndex >= visible ? Math.ceil((activeIndex + 1) / PAGE) * PAGE : visible

  useEffect(() => {
    if (!activeId) return
    const node = listRef.current?.querySelector(`[data-row-id="${CSS.escape(activeId)}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeId, shown])

  const groups = useMemo(() => {
    const out: { key: string; rows: SidebarRow[] }[] = []
    for (const row of rows.slice(0, shown)) {
      const last = out.at(-1)
      if (last?.key === row.group) last.rows.push(row)
      else out.push({ key: row.group, rows: [row] })
    }
    return out
  }, [rows, shown])

  const conversationCount = indexProgress && !index.length ? indexProgress.conversations : index.length
  const code = source === 'code'
  const sessionCount =
    catalog?.projects.reduce((total, project) => total + project.sessionCount, 0) ??
    codeManifest?.sessionCount ??
    0
  const folderCount =
    catalog?.projects.filter((project) => project.sessionCount > 0).length ??
    codeManifest?.projectCount ??
    0
  const exportReady = manifest?.configured !== false
  const codeReady = codeManifest?.configured === true
  const root = code ? codeManifest?.root : manifest?.root

  const counts: Record<Section, string> = {
    conversations: conversationCount.toLocaleString(),
    projects: String(projects.length),
    memories: String(
      Object.keys(projectMemories).length + (hasGlobalMemory ? 1 : 0) + memoryFiles.length,
    ),
    activity: '',
    'code-sessions': sessionCount.toLocaleString(),
    'code-projects': folderCount.toLocaleString(),
    'code-prompts': '',
  }

  return (
    <aside
      inert={inert}
      className={cn(
        'flex h-full w-[21rem] shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground',
        className,
      )}
    >
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onView(code ? { kind: 'code-welcome' } : { kind: 'welcome' })}
            className="-ms-1 rounded px-1 py-0.5 text-sm font-semibold tracking-tight outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {code ? 'Claude Code' : 'Claude export'}
          </button>
          <p className="truncate font-mono text-[11px] text-muted-foreground" title={root}>
            {root ?? 'reading manifest…'}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onToggleDark} aria-label="Toggle theme">
          {dark ? <Sun /> : <Moon />}
        </Button>
        {onClose ? (
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close the menu">
            <X />
          </Button>
        ) : null}
      </div>

      <div className="px-2 pt-2">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1">
          {(['export', 'code'] as const).map((key) => {
            const { label, icon: Icon } = SOURCE_META[key]
            const ready = key === 'export' ? exportReady : codeReady
            return (
              <button
                key={key}
                type="button"
                disabled={!ready}
                title={ready ? undefined : reasonFor(key, codeManifest)}
                onClick={() => onSource(key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                  source === key
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                  !ready && 'cursor-not-allowed opacity-50 hover:text-muted-foreground',
                )}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{label}</span>
                <span className="ms-auto tabular-nums opacity-70">
                  {key === 'export' ? conversationCount.toLocaleString() : sessionCount.toLocaleString()}
                </span>
              </button>
            )
          })}
        </div>
        {!exportReady || !codeReady ? (
          <SourceNote which={codeReady ? 'export' : 'code'} codeManifest={codeManifest} onView={onView} />
        ) : null}
      </div>

      <nav className="grid grid-cols-2 gap-1 p-2">
        {SECTIONS_OF_SOURCE[source].map((key) => {
          const { label, icon: Icon } = SECTION_META[key]
          return (
            <button
              key={key}
              onClick={() => {
                onSection(key)
                if (key === 'activity') onView({ kind: 'activity' })
                if (key === 'code-prompts') onView({ kind: 'code-prompts' })
              }}
              className={cn(
                'flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors',
                section === key
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                  : 'text-muted-foreground hover:bg-sidebar-accent/60',
              )}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{label}</span>
              <span className="ms-auto text-[11px] tabular-nums opacity-70">{counts[key]}</span>
            </button>
          )
        })}
      </nav>

      {sectionHasList(section) ? (
        <div className="space-y-2 px-3 pb-2">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={filterRef}
              value={filter}
              onChange={(event) => onFilter(event.target.value)}
              onKeyDown={(event) => {
                // The shell ignores a key press aimed at a field, so Escape is
                // handled here. Otherwise "/" then Escape would do nothing.
                if (event.key === 'Escape' && filter) onFilter('')
              }}
              placeholder={PLACEHOLDERS[section]}
              // text-base below md, or iOS zooms the page when the field takes focus.
              className="h-9 ps-8 text-base md:h-8 md:text-sm"
            />
          </div>
          {(section === 'conversations' || section === 'code-sessions') && filter.trim() ? (
            <Button
              variant="secondary"
              size="sm"
              className="w-full justify-start"
              onClick={() => onDeepSearch(filter.trim())}
            >
              <Text />
              <span className="truncate">
                Search every {code ? 'session' : 'message'} for "{filter.trim()}"
              </span>
            </Button>
          ) : null}
        </div>
      ) : null}

      <ScrollArea className="min-h-0 flex-1" viewportRef={listRef}>
        <div className="px-2 pb-6">
          {section === 'conversations' && index.length === 0 ? (
            <IndexingState progress={indexProgress} />
          ) : null}

          {sectionHasList(section) && !(section === 'conversations' && index.length === 0) ? (
            <>
              {groups.map((group) => (
                <div key={group.key || 'flat'}>
                  {group.key ? (
                    <p className="sticky top-0 z-10 bg-sidebar/95 px-2 py-1.5 text-[11px] font-medium text-muted-foreground backdrop-blur">
                      {monthLabel(group.key)}
                    </p>
                  ) : null}
                  {group.rows.map((row) => (
                    <Row
                      key={row.id}
                      id={row.id}
                      active={row.id === activeId}
                      title={row.title}
                      subtitle={row.subtitle}
                      meta={row.meta}
                      onClick={() => onView(row.view)}
                    />
                  ))}
                </div>
              ))}
              {shown < rows.length ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 w-full"
                  onClick={() => setVisible(shown + PAGE * 2)}
                >
                  Show more ({(rows.length - shown).toLocaleString()} left)
                </Button>
              ) : null}
              {rows.length === 0 ? <Empty>No {NOUNS[section]} matches.</Empty> : null}
            </>
          ) : null}

          {section === 'activity' ? (
            <div className="space-y-2 px-2 py-2 text-xs text-muted-foreground">
              <p>Account details and sign in history are in the main view.</p>
              {manifest ? (
                <ul className="space-y-1">
                  {Object.values(manifest.files ?? {})
                    .filter(Boolean)
                    .map((file) => (
                      <li key={file!.name} className="flex justify-between gap-2 font-mono">
                        <span className="truncate">{file!.name}</span>
                        <span className="shrink-0">{formatBytes(file!.size)}</span>
                      </li>
                    ))}
                  <li className="flex justify-between gap-2 font-mono">
                    <span>projects/</span>
                    <span>{manifest.projects?.length ?? 0} files</span>
                  </li>
                </ul>
              ) : null}
              <Button variant="outline" size="sm" className="mt-2 w-full" onClick={onChangeFolder}>
                <FolderSearch /> Change the export folder
              </Button>
              <Button variant="outline" size="sm" className="w-full" onClick={onRebuildIndex}>
                <RefreshCw /> Rebuild the index
              </Button>
              <p>
                The index is kept against the size and the date of conversations.json. Rebuild it
                only if a replacement export kept both.
              </p>
            </div>
          ) : null}

          {section === 'code-prompts' ? (
            <div className="space-y-2 px-2 py-2 text-xs text-muted-foreground">
              <p>Every prompt you have typed, newest first, is in the main view.</p>
              <ul className="space-y-1">
                <li className="flex justify-between gap-2 font-mono">
                  <span>projects/</span>
                  <span className="shrink-0">{formatCount(folderCount, 'folder')}</span>
                </li>
                <li className="flex justify-between gap-2 font-mono">
                  <span>history.jsonl</span>
                  <span className="shrink-0">
                    {codeManifest?.hasHistory
                      ? formatBytes(catalog?.historySize) || 'reading…'
                      : 'missing'}
                  </span>
                </li>
              </ul>
              <Button
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                onClick={() => onView({ kind: 'code-setup' })}
              >
                <FolderSearch /> Change the .claude folder
              </Button>
              <p>
                Sessions are read where they sit. Nothing under that folder is copied or changed.
              </p>
            </div>
          ) : null}
        </div>
      </ScrollArea>
    </aside>
  )
}

/** Why a source cannot be opened, in the same words the switch shows on hover. */
function reasonFor(source: Source, codeManifest: CodeManifest | null): string {
  if (source === 'export') return 'No claude.ai export folder is set.'
  return codeManifest
    ? 'No .claude folder is set.'
    : 'This server does not serve Claude Code sessions.'
}

function SourceNote({
  which,
  codeManifest,
  onView,
}: {
  which: Source
  codeManifest: CodeManifest | null
  onView: (view: View) => void
}) {
  // A server with no Claude Code block has no folder to be pointed at either.
  const fixable = which === 'export' || Boolean(codeManifest)
  return (
    <p className="mt-1.5 px-1 text-[11px] leading-snug text-muted-foreground">
      {reasonFor(which, codeManifest)}{' '}
      {fixable ? (
        <button
          type="button"
          onClick={() => onView(which === 'export' ? { kind: 'setup' } : { kind: 'code-setup' })}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Point it at one
        </button>
      ) : null}
    </p>
  )
}

function Row({
  id,
  active,
  title,
  subtitle,
  meta,
  onClick,
}: {
  id: string
  active: boolean
  title: string
  subtitle?: string
  meta?: string
  onClick: () => void
}) {
  return (
    <button
      data-row-id={id}
      onClick={onClick}
      className={cn(
        'mb-0.5 w-full rounded-lg px-2.5 py-2 text-left transition-colors',
        active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent/50',
      )}
    >
      <p className="truncate text-[13px] font-medium">{title}</p>
      {subtitle ? (
        <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">{subtitle}</p>
      ) : null}
      {meta ? <p className="mt-0.5 text-[11px] text-muted-foreground/70">{meta}</p> : null}
    </button>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-6 text-center text-xs text-muted-foreground">{children}</p>
}

function IndexingState({ progress }: { progress: IndexProgress | null }) {
  const percent = progress?.total ? Math.round((progress.bytesRead / progress.total) * 100) : 0
  return (
    <div className="space-y-3 px-2 py-4">
      <div>
        <p className="text-xs font-medium">Indexing conversations.json</p>
        <p className="text-[11px] text-muted-foreground">
          {progress
            ? `${formatBytes(progress.bytesRead)} of ${formatBytes(progress.total)} · ${formatCount(
                progress.conversations,
                'conversation',
              )}`
            : 'Reading the export…'}
        </p>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-[11px] text-muted-foreground">
        This runs once. The byte offsets are cached, so later visits open at once.
      </p>
      <div className="space-y-2 pt-2">
        {[0, 1, 2, 3, 4].map((row) => (
          <Skeleton key={row} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    </div>
  )
}
