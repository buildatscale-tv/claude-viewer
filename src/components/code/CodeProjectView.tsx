import { useState } from 'react'
import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  FolderCode,
  GitBranch,
  HardDrive,
  MessagesSquare,
  Search,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { formatBytes, formatCount, formatDate, monthKey, monthLabel } from '@/lib/format'
import type { CodeProject, CodeSession } from '@/lib/codeTypes'

type Props = {
  project: CodeProject
  onOpen: (session: CodeSession) => void
  onSearch: (query: string) => void
}

/**
 * The date a session is filed under. Some files carry no timestamp in their
 * head or tail, so the last write to the file is the closest honest stand in.
 */
function whenOf(session: CodeSession): string {
  if (session.last) return session.last
  return session.mtime ? new Date(session.mtime).toISOString() : ''
}

function startOf(session: CodeSession): string {
  if (session.first) return session.first
  return whenOf(session)
}

const TITLE_SOURCE_NOTE: Record<CodeSession['titleSource'], string> = {
  'ai-title': '',
  summary: 'titled by its summary record',
  prompt: 'titled by its first prompt',
  none: 'no title record and no prompt to fall back on',
}

/**
 * One project folder. The heading is the real working directory read from a
 * record inside a session, never the folder name. The folder name is a lossy
 * encoding, where a slash, a dot, and a real dash all become the same
 * character, so decoding it would invent a path that was never there.
 */
export function CodeProjectView({ project, onOpen, onSearch }: Props) {
  const [words, setWords] = useState('')

  const sessions = [...project.sessions].sort((a, b) => whenOf(b).localeCompare(whenOf(a)))
  const oldest = sessions.length ? startOf(sessions[sessions.length - 1]) : ''
  const newest = sessions.length ? whenOf(sessions[0]) : ''

  const branches = new Map<string, number>()
  const versions = new Set<string>()
  for (const session of project.sessions) {
    if (session.gitBranch) branches.set(session.gitBranch, (branches.get(session.gitBranch) ?? 0) + 1)
    if (session.version) versions.add(session.version)
  }
  const branchRows = [...branches.entries()].sort((a, b) => b[1] - a[1])

  const groups: { key: string; rows: CodeSession[] }[] = []
  for (const session of sessions) {
    const key = monthKey(whenOf(session))
    const last = groups[groups.length - 1]
    if (last?.key === key) last.rows.push(session)
    else groups.push({ key, rows: [session] })
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-6">
        <FolderCode className="mb-2 size-6 text-primary" />
        {project.cwd ? (
          <h1 className="font-mono text-lg font-semibold break-all md:text-xl">{project.cwd}</h1>
        ) : (
          <h1 className="text-lg font-semibold tracking-tight md:text-xl">
            A folder with no recorded working directory
          </h1>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {project.cwd ? (
            project.cwdExists ? (
              <Badge variant="ghost" className="gap-1">
                <CircleCheck className="size-3" /> still on disk
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1">
                <CircleAlert className="size-3" /> not on disk
              </Badge>
            )
          ) : null}
          <Badge variant="ghost" className="gap-1">
            <MessagesSquare className="size-3" /> {formatCount(project.sessionCount, 'session')}
          </Badge>
          <Badge variant="ghost" className="gap-1">
            <HardDrive className="size-3" /> {formatBytes(project.bytes)}
          </Badge>
          {oldest && newest ? (
            <Badge variant="ghost" className="gap-1">
              <CalendarDays className="size-3" />
              {formatDate(oldest) === formatDate(newest)
                ? formatDate(newest)
                : `${formatDate(oldest)} to ${formatDate(newest)}`}
            </Badge>
          ) : null}
        </div>

        <p className="mt-3 text-sm text-muted-foreground">
          {project.cwd
            ? 'The path above comes from a record inside a session, so it is the directory Claude Code was actually run in.'
            : 'No record in these files carries a cwd, so the true path is unknown. The folder name below is all there is, and it cannot be decoded back into a path.'}{' '}
          Claude Code stores them under the folder name{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
            {project.dir}
          </code>
          .
        </p>

        {/* A missing folder is ordinary, not a failure, so it is said plainly
            rather than in the colour reserved for something going wrong. */}
        {project.cwd && !project.cwdExists ? (
          <p className="mt-3 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
            Nothing sits at that path now. It was moved, renamed, or deleted after these sessions
            were written. The sessions themselves are still here and still readable.
          </p>
        ) : null}

        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault()
            if (words.trim()) onSearch(words.trim())
          }}
        >
          <Input
            value={words}
            onChange={(event) => setWords(event.target.value)}
            placeholder="Words to look for"
            spellCheck={false}
          />
          <Button type="submit" variant="outline" disabled={!words.trim()}>
            <Search /> Search sessions
          </Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">
          The search reads every session on this machine, not only this folder.
        </p>
      </header>

      {branchRows.length ? (
        <section className="mb-6">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold tracking-tight">
            <GitBranch className="size-4 text-muted-foreground" />
            {formatCount(branchRows.length, 'branch', 'branches')} seen
          </h2>
          <div className="flex flex-wrap gap-2">
            {branchRows.map(([branch, count]) => (
              <Badge key={branch} variant="outline" className="font-mono text-[11px]">
                {branch}
                <span className="ml-1 text-muted-foreground tabular-nums">{count}</span>
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      {versions.size ? (
        <p className="mb-6 text-xs text-muted-foreground">
          Written by Claude Code {[...versions].sort().join(', ')}.
        </p>
      ) : null}

      <Separator className="mb-4" />

      {sessions.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          This folder holds no session file at its top level. Claude Code leaves one behind when a
          run only produced subfolders.
        </p>
      ) : (
        <section>
          <h2 className="mb-2 text-sm font-semibold tracking-tight">
            {formatCount(sessions.length, 'session')}
          </h2>
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.key}>
                <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">
                  {monthLabel(group.key)}
                </p>
                <div className="space-y-2">
                  {group.rows.map((session) => (
                    <SessionRow key={session.id} session={session} onOpen={onOpen} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function SessionRow({
  session,
  onOpen,
}: {
  session: CodeSession
  onOpen: (session: CodeSession) => void
}) {
  const note = TITLE_SOURCE_NOTE[session.titleSource]
  return (
    <button
      onClick={() => onOpen(session)}
      className="block w-full rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40"
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium break-words">
          {session.title || 'Untitled session'}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatDate(whenOf(session))}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="font-mono">{session.id.slice(0, 8)}</span>
        <span className="tabular-nums">{formatBytes(session.size)}</span>
        {session.gitBranch ? (
          <span className="inline-flex items-center gap-1 font-mono">
            <GitBranch className="size-3" />
            {session.gitBranch}
          </span>
        ) : null}
        {session.hasToolResults ? <span>tool output on disk</span> : null}
        {note ? <span className="italic">{note}</span> : null}
      </div>
    </button>
  )
}
