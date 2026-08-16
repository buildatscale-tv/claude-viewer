// One Claude Code session, drawn as the run it was.
//
// The reader pages the file, so this view holds a window of records rather
// than the whole session. The biggest session on this machine is 76.7 MB and
// drawing it in one go locks the tab, so the view opens on the tail and offers
// a load earlier control. Everything on screen is folded by sessionThread,
// which attaches a tool result to the call that asked for it and counts the
// bookkeeping records instead of drawing them.
//
// A progress record is never drawn. It is the streaming trace of an assistant
// turn that also appears in full a few lines later, so drawing it would show
// the same turn twice. The count sits in the summary, with the reason.
//
// The transcripts of the subagents this session ran are listed here as well as
// nested under the calls that started them. Both, because a quarter of them are
// named by nothing in the parent. The listing is one small request. The
// transcripts themselves are read only when a control is opened.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Bot,
  CalendarDays,
  Cpu,
  Download,
  FolderTree,
  GitBranch,
  Hash,
  Layers,
  Loader2,
  Timer,
  Wrench,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Fold, InlineError } from '@/components/code/ToolOutput'
import {
  joinWindows,
  nestedAgentIds,
  splitSubagents,
  SubagentNestContext,
  type SubagentNest,
} from '@/components/code/SubagentNest'
import { SubagentSection, SubagentTranscript } from '@/components/code/SubagentTranscript'
import { CompactDivider, TurnCard, TurnNote } from '@/components/code/TurnCard'
import { formatDuration, shortModel } from '@/components/code/ToolText'
import {
  DEFAULT_WINDOW_RECORDS,
  fetchSubagents,
  sessionStats,
  subagentNameOf,
  threadOf,
  type SessionReader,
  type SessionWindow,
} from '@/lib/codeData'
import { CopyReference } from '@/components/CopyReference'
import { sessionReference } from '@/lib/codeReference'
import { readSessionMarkdown, sessionFileName, sessionMarkdown } from '@/lib/sessionMarkdown'
import type { CodeSession, CodeSubagent } from '@/lib/codeTypes'
import { formatBytes, formatCount, formatDateTime } from '@/lib/format'

/**
 * How many windows the view walks back looking for the message an address
 * names. A search hit can sit anywhere in a session of tens of thousands of
 * lines, and walking the whole file to find it would defeat the pagination, so
 * the hunt is bounded and says so when it comes up short.
 */
const FOCUS_ROUNDS = 6

const holdsUuid = (records: SessionWindow, uuid: string) =>
  records.lines.some((line) => line.record.uuid === uuid)

/** A row of counted things, drawn as badges. Empty gives nothing. */
function Counts({ label, counts }: { label: string; counts: Record<string, number> }) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1])
  if (!entries.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {entries.map(([name, count]) => (
        <Badge key={name} variant="outline" className="font-mono text-[10px]">
          {name}
          {count > 1 ? ` ${count}` : ''}
        </Badge>
      ))}
    </div>
  )
}

function Meta({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {icon}
      <span className="min-w-0 break-all">{children}</span>
    </span>
  )
}

type Props = {
  session: CodeSession
  reader: SessionReader
  /** The file on disk, shown in the header and copied in a reference. */
  path: string
  focusMessageUuid?: string
}

export function SessionView({ session, reader, path, focusMessageUuid }: Props) {
  const [page, setPage] = useState<SessionWindow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [focusMissing, setFocusMissing] = useState(false)
  const [agents, setAgents] = useState<CodeSubagent[]>([])
  const [agentsReady, setAgentsReady] = useState(false)
  const [agentsError, setAgentsError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [downloadAt, setDownloadAt] = useState<{ done: number; total: number } | null>(null)
  /** Turn to hold in place after earlier records are put above it. */
  const anchor = useRef<string | null>(null)
  const focused = useRef<string | null>(null)
  const downloadStop = useRef<AbortController | null>(null)

  useEffect(() => {
    let cancelled = false
    const stop = new AbortController()
    setPage(null)
    setError(null)
    setFocusMissing(false)
    focused.current = null

    async function open() {
      try {
        let loaded = await reader.readTail(DEFAULT_WINDOW_RECORDS, stop.signal)
        // A pasted address can name a message far above the tail. Walk back a
        // window at a time until it is on screen, or until the bound is spent.
        if (focusMessageUuid) {
          let rounds = 0
          while (!holdsUuid(loaded, focusMessageUuid) && loaded.hasEarlier && rounds < FOCUS_ROUNDS) {
            rounds++
            const earlier = await reader.readBefore(loaded.from, DEFAULT_WINDOW_RECORDS, stop.signal)
            if (!earlier.lines.length) break
            loaded = joinWindows(earlier, loaded)
          }
          if (!cancelled && !holdsUuid(loaded, focusMessageUuid)) setFocusMissing(true)
        }
        if (!cancelled) setPage(loaded)
      } catch (failure) {
        // An abort is this view being replaced, not a fault worth reporting.
        if (cancelled || (failure as Error)?.name === 'AbortError') return
        setError(String(failure))
      }
    }

    void open()
    return () => {
      cancelled = true
      stop.abort()
    }
  }, [reader, focusMessageUuid])

  // The names of the transcripts beside this session, never their contents.
  // The catalog carries a count, but it is keyed on the session file and a
  // background run can be written without the session file moving, so the
  // folder is asked directly. One small request, no transcript bytes.
  useEffect(() => {
    const stop = new AbortController()
    setAgents([])
    setAgentsReady(false)
    setAgentsError(null)
    fetchSubagents(session.dir, session.id, stop.signal).then(
      (found) => {
        setAgents(found)
        setAgentsReady(true)
      },
      (failure: Error) => {
        if (failure?.name === 'AbortError') return
        setAgentsError(String(failure))
        setAgentsReady(true)
      },
    )
    return () => stop.abort()
  }, [session.dir, session.id])

  const thread = useMemo(() => (page ? threadOf(page) : null), [page])
  const stats = useMemo(() => (page ? sessionStats(page.lines) : null), [page])

  const loadEarlier = useCallback(async () => {
    if (!page || loadingEarlier || !page.hasEarlier) return
    setLoadingEarlier(true)
    // Prepending moves everything down, so the turn at the top is put back
    // where the reader left it once the new records are in the page.
    anchor.current = page.lines.find((line) => line.record.uuid)?.record.uuid ?? null
    try {
      const earlier = await reader.readBefore(page.from, DEFAULT_WINDOW_RECORDS)
      setPage((current) => (current ? joinWindows(earlier, current) : earlier))
    } catch (failure) {
      setError(String(failure))
    } finally {
      setLoadingEarlier(false)
    }
  }, [reader, page, loadingEarlier])

  useEffect(() => {
    if (!page) return
    if (anchor.current) {
      const target = document.getElementById(`message-${anchor.current}`)
      anchor.current = null
      target?.scrollIntoView({ block: 'start' })
      return
    }
    // Only once per address, so loading earlier does not drag the page back.
    if (!focusMessageUuid || focused.current === focusMessageUuid) return
    const target = document.getElementById(`message-${focusMessageUuid}`)
    if (!target) return
    focused.current = focusMessageUuid
    target.scrollIntoView({ block: 'center' })
  }, [page, focusMessageUuid])

  const summary = thread?.summary
  const title = session.title || summary?.title || 'Untitled session'
  const cwd = summary?.cwd || ''

  // Only the calls on screen count as linked. A record holds a bare agent id
  // and the listing holds file stems, so the two only meet through
  // subagentNameOf, and skipping it makes every transcript look unnamed.
  const linked = useMemo(
    () => splitSubagents(agents, nestedAgentIds(thread)).linked,
    [agents, thread],
  )

  const nest = useMemo<SubagentNest>(() => {
    const byName = new Map(agents.map((agent) => [agent.name, agent]))
    return {
      find: (agentId) => byName.get(subagentNameOf(agentId)) ?? null,
      ready: agentsReady,
      render: (agent) => (
        <SubagentTranscript key={agent.name} session={session} agent={agent} origin="call" />
      ),
    }
  }, [agents, agentsReady, session])

  useEffect(() => () => downloadStop.current?.abort(), [])

  /**
   * Writes every turn in the file, not the window on screen.
   *
   * The view opens on the last 200 records, so a download built from what is
   * rendered would quietly drop most of a long session and the file would look
   * complete. readSessionMarkdown reads the whole session instead, and reports
   * how far it has got, because that read takes real time on a large one.
   */
  async function downloadMarkdown() {
    if (downloading) return
    const stop = new AbortController()
    downloadStop.current = stop
    setDownloading(true)
    setDownloadAt(null)
    try {
      const meta = { ...session, title }
      const markdown = await readSessionMarkdown(
        meta,
        reader,
        (done, total) => setDownloadAt({ done, total }),
        stop.signal,
      )
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = sessionFileName(meta)
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      // Revoked on the next turn. A revoke in the same tick as the click can
      // cancel the download before the browser has read the blob.
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (failure) {
      if ((failure as Error)?.name !== 'AbortError') setError(String(failure))
    } finally {
      setDownloading(false)
      setDownloadAt(null)
    }
  }
  const models = stats?.models.map(shortModel) ?? []
  const branches = stats?.branches ?? []
  const partial = page?.hasEarlier ?? false

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-balance md:text-2xl">{title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            {downloading ? (
              <span className="text-xs text-muted-foreground">
                Reading the whole file
                {downloadAt
                  ? `, ${downloadAt.done.toLocaleString()} of ${downloadAt.total.toLocaleString()} lines`
                  : ''}
              </span>
            ) : null}
            {/* Markdown here is the window on screen, which is the last 200
                records on a long session. Download .md beside it reads the
                whole file, and its own title says so. */}
            <CopyReference
              reference={sessionReference(path, { ...session, title }, thread?.items.length ?? null)}
              label="Copy"
              json={() => session}
              text={() =>
                thread ? sessionMarkdown({ ...session, title }, thread) : title
              }
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => void downloadMarkdown()}
              disabled={downloading}
              title={`Download every turn as ${sessionFileName({ ...session, title })}. Reads the whole ${formatBytes(session.size)} file, not the part on screen.`}
            >
              {downloading ? <Loader2 className="animate-spin" /> : <Download />}
              Download .md
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
          <Meta icon={<FolderTree className="size-3.5 shrink-0" />}>
            <span className="font-mono">{cwd || session.dir}</span>
          </Meta>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {session.first ? (
              <Meta icon={<CalendarDays className="size-3.5 shrink-0" />}>
                {formatDateTime(session.first)}
                {session.last && session.last !== session.first ? (
                  <> to {formatDateTime(session.last)}</>
                ) : null}
              </Meta>
            ) : null}
            {branches.length ? (
              <Meta icon={<GitBranch className="size-3.5 shrink-0" />}>{branches.join(', ')}</Meta>
            ) : null}
            {models.length ? (
              <Meta icon={<Cpu className="size-3.5 shrink-0" />}>{models.join(', ')}</Meta>
            ) : null}
            {stats?.activeMs ? (
              <Meta icon={<Timer className="size-3.5 shrink-0" />}>
                {formatDuration(stats.activeMs)} working
              </Meta>
            ) : null}
            {stats ? (
              <Meta icon={<Layers className="size-3.5 shrink-0" />}>
                {stats.totalTokens.toLocaleString()} tokens
              </Meta>
            ) : null}
            {stats?.toolCallCount ? (
              <Meta icon={<Wrench className="size-3.5 shrink-0" />}>
                {formatCount(stats.toolCallCount, 'tool call')}
              </Meta>
            ) : null}
            {agents.length ? (
              <Meta icon={<Bot className="size-3.5 shrink-0" />}>
                {formatCount(agents.length, 'subagent transcript')}
              </Meta>
            ) : null}
          </div>
          <Meta icon={<Hash className="size-3.5 shrink-0" />}>
            <span className="font-mono">{session.id}</span>
          </Meta>
        </div>

        {summary ? (
          <div className="mt-4">
            <Fold
              title={
                <>
                  Session summary
                  {summary.progressCount ? (
                    <span className="text-muted-foreground">
                      {' '}
                      · {formatCount(summary.progressCount, 'progress record')} hidden
                    </span>
                  ) : null}
                </>
              }
              tone="border-border bg-muted/30"
            >
              <div className="space-y-2 text-xs">
                <p className="text-muted-foreground">
                  {formatCount(summary.turns, 'turn')} in view, {summary.userTurns} from you and{' '}
                  {summary.assistantTurns} from Claude. The file holds{' '}
                  {formatCount(page?.totalLines ?? 0, 'line')} and {formatBytes(session.size)}.
                  {partial
                    ? ` Reading from line ${(page?.from ?? 0) + 1}. Everything below is measured over what is loaded, not the whole file.`
                    : ''}
                </p>

                {stats ? (
                  <p className="text-muted-foreground">
                    Tokens: {stats.inputTokens.toLocaleString()} in,{' '}
                    {stats.outputTokens.toLocaleString()} out,{' '}
                    {stats.cacheReadTokens.toLocaleString()} read from cache,{' '}
                    {stats.cacheCreationTokens.toLocaleString()} written to cache. A cache read is
                    billed differently from fresh input, so only input and output are added up.
                  </p>
                ) : null}

                {stats?.toolCalls.length ? (
                  <Counts
                    label="Tools"
                    counts={Object.fromEntries(
                      stats.toolCalls.map((tool) => [tool.name, tool.count]),
                    )}
                  />
                ) : null}

                {summary.progressCount ? (
                  <p className="text-muted-foreground">
                    {formatCount(summary.progressCount, 'progress record')} are not drawn. Each one
                    is the streaming trace of an assistant turn that appears in full further down,
                    so drawing them would show the same work twice.
                  </p>
                ) : null}

                <Counts label="System" counts={summary.systemCounts} />
                <Counts label="Attachments" counts={summary.attachmentCounts} />
                <Counts label="Bookkeeping" counts={summary.metaCounts} />
                <Counts label="Unrecognised records" counts={summary.unknownCounts} />
                <Counts label="Unrecognised blocks" counts={summary.unknownBlockCounts} />

                {summary.toolCallsWithoutResult ? (
                  <p className="text-muted-foreground">
                    {formatCount(summary.toolCallsWithoutResult, 'tool call')} have no result in
                    this page.
                  </p>
                ) : null}
                {summary.toolResultsWithoutCall ? (
                  <p className="text-muted-foreground">
                    {formatCount(summary.toolResultsWithoutCall, 'tool result')} name a call that
                    sits above this page.
                  </p>
                ) : null}
                {summary.chainGaps.length ? (
                  <p className="text-muted-foreground">
                    {formatCount(summary.chainGaps.length, 'turn')} name a parent that is not in
                    this window
                    {summary.chainGaps.some((gap) => gap.atCompactBoundary)
                      ? ', which is what a compaction does to the chain'
                      : ''}
                    . The order is left as the file has it.
                  </p>
                ) : null}
                {summary.skippedLines ? (
                  <p className="text-muted-foreground">
                    {formatCount(summary.skippedLines, 'line')} held no readable JSON and were
                    skipped.
                  </p>
                ) : null}
                {summary.truncatedTail ? (
                  <p className="text-muted-foreground">
                    The last line of the file is cut short, so this session is being written right
                    now.
                  </p>
                ) : null}
                {page?.cappedByBytes ? (
                  <p className="text-muted-foreground">
                    The window stopped at the byte cap for one request, so fewer turns loaded than
                    asked for. Load earlier to keep going.
                  </p>
                ) : null}

                <p className="font-mono break-all text-muted-foreground">{path}</p>
              </div>
            </Fold>
          </div>
        ) : null}

        {agents.length ? (
          <div className="mt-3">
            <SubagentSection
              session={session}
              agents={agents}
              linked={linked}
              error={agentsError}
            />
          </div>
        ) : null}
        {!agents.length && agentsError ? (
          <div className="mt-3">
            <InlineError>{agentsError}</InlineError>
          </div>
        ) : null}
      </header>

      <Separator className="mb-6" />

      {error ? <InlineError>{error}</InlineError> : null}

      {!page && !error ? (
        <div className="space-y-4">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : null}

      {focusMissing ? (
        <p className="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          The message this address names sits further back than the last{' '}
          {FOCUS_ROUNDS * DEFAULT_WINDOW_RECORDS} records. Load earlier to reach it.
        </p>
      ) : null}

      {page?.hasEarlier ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" onClick={loadEarlier} disabled={loadingEarlier}>
            {loadingEarlier ? <Loader2 className="animate-spin" /> : <ArrowUp />}
            Load earlier turns
          </Button>
          <span className="text-xs text-muted-foreground">
            Reading from line {page.from + 1} of {page.totalLines.toLocaleString()}.
          </span>
        </div>
      ) : null}

      {/* The seam a Task call reaches its transcript through. TurnCard sits in
          between and belongs to another chunk, so the renderer travels here. */}
      <SubagentNestContext.Provider value={nest}>
        <div className="space-y-4">
          {thread?.items.map((item) => {
            if (item.kind === 'compact') {
              return (
                <CompactDivider
                  key={`compact-${item.boundary.line}`}
                  boundary={item.boundary}
                />
              )
            }
            if (item.kind === 'note') {
              return <TurnNote key={`note-${item.note.line}`} note={item.note} />
            }
            return (
              <TurnCard
                key={item.turn.uuid || `turn-${item.turn.line}`}
                turn={item.turn}
                dir={session.dir}
                id={session.id}
                path={path}
                highlighted={focusMessageUuid === item.turn.uuid}
              />
            )
          })}
        </div>
      </SubagentNestContext.Provider>

      {thread && !thread.items.length ? (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          This window holds no conversation records. The session file carries only bookkeeping at
          this point.
        </p>
      ) : null}
    </div>
  )
}
