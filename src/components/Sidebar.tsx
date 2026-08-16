import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Brain,
  FolderOpen,
  FolderSearch,
  MessagesSquare,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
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
import type { ConversationMeta, ExportFileInfo, Manifest, Project } from '@/lib/types'
import { cn } from '@/lib/utils'
import { activeRowId, type Section, type SidebarRow, type View } from '@/lib/view'

export type { Section } from '@/lib/view'

const SECTIONS: { key: Section; label: string; icon: React.ElementType }[] = [
  { key: 'conversations', label: 'Conversations', icon: MessagesSquare },
  { key: 'projects', label: 'Projects', icon: FolderOpen },
  { key: 'memories', label: 'Memories', icon: Brain },
  { key: 'activity', label: 'Account', icon: ShieldCheck },
]

const PAGE = 120

const NOUNS: Record<Section, string> = {
  conversations: 'conversation',
  projects: 'project',
  memories: 'memory',
  activity: 'file',
}

type Props = {
  manifest: Manifest | null
  section: Section
  onSection: (section: Section) => void
  index: ConversationMeta[]
  indexProgress: IndexProgress | null
  projects: { file: ExportFileInfo; project: Project }[]
  projectMemories: Record<string, string>
  hasGlobalMemory: boolean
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
  section,
  onSection,
  index,
  indexProgress,
  projects,
  projectMemories,
  hasGlobalMemory,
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
            onClick={() => onView({ kind: 'welcome' })}
            className="-ms-1 rounded px-1 py-0.5 text-sm font-semibold tracking-tight outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Claude export
          </button>
          <p className="truncate font-mono text-[11px] text-muted-foreground" title={manifest?.root}>
            {manifest?.root ?? 'reading manifest…'}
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

      <nav className="grid grid-cols-2 gap-1 p-2">
        {SECTIONS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => {
              onSection(key)
              if (key === 'activity') onView({ kind: 'activity' })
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
            <span className="ms-auto text-[11px] tabular-nums opacity-70">
              {key === 'conversations'
                ? conversationCount.toLocaleString()
                : key === 'projects'
                  ? projects.length
                  : key === 'memories'
                    ? Object.keys(projectMemories).length + (hasGlobalMemory ? 1 : 0)
                    : ''}
            </span>
          </button>
        ))}
      </nav>

      {section !== 'activity' ? (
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
              placeholder={section === 'conversations' ? 'Filter titles and openers' : 'Filter names'}
              // text-base below md, or iOS zooms the page when the field takes focus.
              className="h-9 ps-8 text-base md:h-8 md:text-sm"
            />
          </div>
          {section === 'conversations' && filter.trim() ? (
            <Button
              variant="secondary"
              size="sm"
              className="w-full justify-start"
              onClick={() => onDeepSearch(filter.trim())}
            >
              <Text />
              <span className="truncate">Search every message for "{filter.trim()}"</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      <ScrollArea className="min-h-0 flex-1" viewportRef={listRef}>
        <div className="px-2 pb-6">
          {section === 'conversations' && index.length === 0 ? (
            <IndexingState progress={indexProgress} />
          ) : null}

          {section !== 'activity' && !(section === 'conversations' && index.length === 0) ? (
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
        </div>
      </ScrollArea>
    </aside>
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
