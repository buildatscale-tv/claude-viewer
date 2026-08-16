// A subagent transcript, drawn as the nested run it was.
//
// A transcript is a separate file at
// `projects/<dir>/<session>/subagents/agent-<id>.jsonl`. It holds the same
// record shapes a session holds, every one of them marked `isSidechain: true`,
// so the same reader, the same fold, and the same turn cards cover it. The
// nesting is drawn with a rule down the left edge and a tinted frame, because
// otherwise a nested run reads as part of the parent conversation.
//
// Nothing here is read until the control is opened. That is H8, and it is not
// a nicety: the transcripts on this machine come to 214 MB across 1,012 files,
// with 19 of them over 1 MB. A Task tool result already carries the subagent's
// own closing text, so a row can look loaded when no request has been made.
// The only proof is the network.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Bot, ChevronRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Fold, InlineError } from '@/components/code/ToolOutput'
import {
  joinWindows,
  subagentKindOf,
  SubagentNestContext,
  NO_NEST,
} from '@/components/code/SubagentNest'
import { CompactDivider, TurnCard, TurnNote } from '@/components/code/TurnCard'
import {
  DEFAULT_WINDOW_RECORDS,
  SessionReader,
  threadOf,
  type SessionThread,
  type SessionWindow,
} from '@/lib/codeData'
import type { CodeSession, CodeSubagent } from '@/lib/codeTypes'
import { formatBytes, formatCount, formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

/** The date span of a transcript, from the listing. Empty when it has none. */
function spanOf(agent: CodeSubagent): string {
  if (!agent.first) return ''
  const first = formatDateTime(agent.first)
  if (!agent.last || agent.last === agent.first) return first
  return `${first} to ${formatDateTime(agent.last)}`
}

/** The turns of a transcript. The same three cases the session list draws. */
function Turns({ thread, session }: { thread: SessionThread; session: CodeSession }) {
  return (
    <div className="space-y-3 border-s-2 border-sky-500/40 ps-3">
      {thread.items.map((item) => {
        if (item.kind === 'compact') {
          return <CompactDivider key={`compact-${item.boundary.line}`} boundary={item.boundary} />
        }
        if (item.kind === 'note') return <TurnNote key={`note-${item.note.line}`} note={item.note} />
        return (
          <TurnCard
            key={item.turn.uuid || `turn-${item.turn.line}`}
            turn={item.turn}
            dir={session.dir}
            id={session.id}
          />
        )
      })}
    </div>
  )
}

type TranscriptProps = {
  session: CodeSession
  agent: CodeSubagent
  /** `call` under the Task that started it, `session` in the list of the rest. */
  origin: 'call' | 'session'
}

export function SubagentTranscript({ session, agent, origin }: TranscriptProps) {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<SessionWindow | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reader = useRef<SessionReader | null>(null)
  const stop = useRef<AbortController | null>(null)

  // A transcript can run to megabytes, so a view that goes away mid read stops
  // the read rather than leaving it to finish into nothing.
  useEffect(() => () => stop.current?.abort(), [])

  const kind = subagentKindOf(agent.name)
  const thread = useMemo(() => (page ? threadOf(page) : null), [page])
  const span = spanOf(agent)

  async function toggle(next: boolean) {
    setOpen(next)
    // H8. The bytes are read on the press and never before, and once read they
    // are kept, so closing and reopening the row costs nothing.
    if (!next || page || loading) return
    const control = new AbortController()
    stop.current = control
    setLoading(true)
    setError(null)
    try {
      reader.current ??= new SessionReader(session, agent)
      setPage(await reader.current.readTail(DEFAULT_WINDOW_RECORDS, control.signal))
    } catch (failure) {
      if ((failure as Error)?.name !== 'AbortError') setError(String(failure))
    } finally {
      setLoading(false)
    }
  }

  async function loadEarlier() {
    const held = page
    if (!held || !reader.current || loadingEarlier || !held.hasEarlier) return
    setLoadingEarlier(true)
    try {
      const earlier = await reader.current.readBefore(held.from, DEFAULT_WINDOW_RECORDS)
      setPage((current) => (current ? joinWindows(earlier, current) : earlier))
    } catch (failure) {
      setError(String(failure))
    } finally {
      setLoadingEarlier(false)
    }
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => void toggle(next)}
      className="rounded-lg border border-sky-500/30 bg-sky-500/5"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium">
        <ChevronRight
          className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
        />
        <Bot className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {kind.label}
          <span className="ms-1.5 font-mono text-muted-foreground">{agent.name}</span>
        </span>
        <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
          {loading ? 'reading' : formatBytes(agent.size)}
        </span>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="space-y-3 border-t border-sky-500/20 px-3 py-2">
          <div className="space-y-1 text-[11px] text-muted-foreground">
            {kind.note ? <p>{kind.note}</p> : null}
            {origin === 'call' ? <p>This is the run the call above started.</p> : null}
            {origin === 'session' && !kind.background ? (
              <p>No call in the loaded window names this transcript.</p>
            ) : null}
            <p className="font-mono break-all">subagents/{agent.name}.jsonl</p>
            <p>
              {formatBytes(agent.size)}
              {span ? ` · ${span}` : ''}
              {page ? ` · ${formatCount(page.totalLines, 'line')}` : ''}
            </p>
          </div>

          {loading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Reading the transcript
            </p>
          ) : null}

          {error ? <InlineError>{error}</InlineError> : null}

          {page?.hasEarlier ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="xs"
                onClick={() => void loadEarlier()}
                disabled={loadingEarlier}
              >
                {loadingEarlier ? <Loader2 className="animate-spin" /> : <ArrowUp />}
                Load earlier turns
              </Button>
              <span className="text-[11px] text-muted-foreground">
                Reading from line {page.from + 1} of {page.totalLines.toLocaleString()}.
              </span>
            </div>
          ) : null}

          {/* A run inside a run cannot nest. Nothing in the archive does it. */}
          {thread ? (
            <SubagentNestContext.Provider value={NO_NEST}>
              <Turns thread={thread} session={session} />
            </SubagentNestContext.Provider>
          ) : null}

          {thread && !thread.items.length ? (
            <p className="text-xs text-muted-foreground">
              This transcript holds no conversation records.
            </p>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** A transcript already drawn under its own call, named again in the list. */
function LinkedRow({ agent }: { agent: CodeSubagent }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-dashed px-3 py-2 text-[11px] text-muted-foreground">
      <Bot className="size-3.5 shrink-0" />
      <span className="font-mono">{agent.name}</span>
      <span>sits under the call that started it, above.</span>
      <span className="ms-auto shrink-0">{formatBytes(agent.size)}</span>
    </div>
  )
}

type SectionProps = {
  session: CodeSession
  agents: readonly CodeSubagent[]
  /** Stems a Task call in the loaded window names. Those draw under the call. */
  linked: ReadonlySet<string>
  error?: string | null
}

/**
 * Every transcript beside the session, listed on the session itself.
 *
 * Required, not a fallback. 37 of 146 transcripts measured in this archive are
 * named by nothing in their parent session, and 101 of the 1,012 here were
 * written by no tool call at all, so a view that only nested them under a call
 * would hide a quarter of them. The list opens itself when it holds one of
 * those, because that is the only place they can be reached.
 */
export function SubagentSection({ session, agents, linked, error }: SectionProps) {
  const unlinked = agents.filter((agent) => !linked.has(agent.name))
  const nested = agents.length - unlinked.length

  return (
    <Fold
      icon={<Bot className="size-3.5 shrink-0" />}
      title={
        <>
          Subagent transcripts
          <span className="text-muted-foreground"> · {formatCount(agents.length, 'file')}</span>
        </>
      }
      aside={
        unlinked.length ? (
          <span className="text-muted-foreground">{unlinked.length} not named by a call</span>
        ) : null
      }
      tone="border-sky-500/30 bg-sky-500/5"
      defaultOpen={unlinked.length > 0}
    >
      <p className="text-xs text-muted-foreground">
        Each one is a separate file beside the session. Nothing is read until you open it.
        {nested === 1 ? ' One is drawn under the call that started it.' : ''}
        {nested > 1 ? ` ${nested} are drawn under the calls that started them.` : ''}
      </p>

      {error ? <InlineError>{error}</InlineError> : null}

      <div className="space-y-2">
        {agents.map((agent) =>
          linked.has(agent.name) ? (
            <LinkedRow key={agent.name} agent={agent} />
          ) : (
            <SubagentTranscript key={agent.name} session={session} agent={agent} origin="session" />
          ),
        )}
      </div>
    </Fold>
  )
}
