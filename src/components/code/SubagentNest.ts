// The seam between a Task call and the transcript it started, and the two
// rules the session view and the transcript view both need: what a transcript
// name says about why it ran, and which transcripts nothing in the session
// names.
//
// Plain functions and one context, no components, so the lint rule in this
// repo stays quiet. ToolText.ts sits beside ToolSummary.tsx for the same
// reason.
//
// The seam is a context rather than a prop because TurnCard sits between
// SessionView and ToolCallBlock and belongs to another chunk. A renderer
// travels through it, so ToolCallBlock never imports the transcript component
// and the three files hold no import cycle.

import { createContext, useContext, type ReactNode } from 'react'
import { subagentNameOf, type SessionThread, type SessionWindow } from '@/lib/codeData'
import type { CodeSubagent } from '@/lib/codeTypes'

/** What a Task call can find out about the transcript it started. */
export type SubagentNest = {
  /** The transcript for a bare agent id, or null when none sits beside it. */
  find: (agentId: string) => CodeSubagent | null
  /** True once the listing has answered, so a miss is really a miss. */
  ready: boolean
  /** Draws one transcript. Null where nesting stops. */
  render: ((agent: CodeSubagent) => ReactNode) | null
}

/**
 * Nesting stops here, and a Task call falls back to naming its file.
 *
 * A transcript is wrapped in this value, so a run inside a run cannot recurse.
 * Measured over 80 transcripts sampled from the archive on this machine: 0 hold
 * a Task call and 0 hold an agentId, so a second level would draw nothing
 * anyway.
 */
export const NO_NEST: SubagentNest = { find: () => null, ready: false, render: null }

export const SubagentNestContext = createContext<SubagentNest>(NO_NEST)

export const useSubagentNest = () => useContext(SubagentNestContext)

/** What a transcript is, read from its file name. */
export type SubagentKind = {
  /** The words for a row. Never a raw stem. */
  label: string
  /** Why it ran, when the name says. Empty when it does not. */
  note: string
  /** True when no Task call could have started it. */
  background: boolean
}

/**
 * A background run names itself in its stem: `agent-a<word>-<id>`. A run a Task
 * started is `agent-a<id>` with no word.
 *
 * Measured over the 1,012 transcripts on this machine: 911 plain, 60
 * `aprompt_suggestion-`, 38 `acompact-`, 3 `aside_question-`. So 101 of them
 * were written by no Task call at all, and a row that showed them as one would
 * be wrong about a tenth of the archive.
 */
const BACKGROUND = /^agent-a([a-z][a-z_]*)-/

const KNOWN: Record<string, string> = {
  prompt_suggestion: 'Prompt suggestion',
  compact: 'Compaction',
  side_question: 'Side question',
}

const WHY: Record<string, string> = {
  prompt_suggestion: 'Claude Code ran this by itself to offer a next prompt.',
  compact: 'Claude Code ran this by itself to compact the context.',
  side_question: 'Claude Code ran this by itself to answer a question beside the main thread.',
}

/** Turns `prompt_suggestion` into `Prompt suggestion` for a kind not seen yet. */
function readable(word: string): string {
  const words = word.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function subagentKindOf(name: string): SubagentKind {
  const found = BACKGROUND.exec(name)
  if (!found) return { label: 'Subagent run', note: '', background: false }
  const word = found[1]
  return {
    label: KNOWN[word] ?? readable(word),
    note: WHY[word] ?? 'Claude Code ran this by itself. No Task call started it.',
    background: true,
  }
}

/**
 * The agent ids that really do draw a control, taken from the calls on screen.
 *
 * Not from `summary.subagentIds`. That list holds every id the window saw,
 * including one on a result whose own `tool_use` block sits above the window,
 * where no call is drawn to hang the transcript on. Subtracting the wider list
 * would call such a transcript linked and leave it reachable from nothing,
 * which is the failure this whole section exists to prevent.
 *
 * The call is not always named `Task`. Measured over 300 sessions on this
 * machine, the tool behind an `agentId` result is `Agent` 155 times and `Task`
 * 109 times, so nothing here tests the name.
 */
export function nestedAgentIds(thread: SessionThread | null): string[] {
  if (!thread) return []
  const ids: string[] = []
  for (const item of thread.items) {
    if (item.kind !== 'turn') continue
    for (const call of item.turn.toolCalls) if (call.subagentId) ids.push(call.subagentId)
  }
  return ids
}

/**
 * The transcripts beside a session, split by whether a call on screen names
 * them.
 *
 * A record holds a bare agent id and the listing holds file stems, so the two
 * are comparable only after `subagentNameOf`. Without it every name misses and
 * the session lists a transcript that is already drawn under its own call.
 */
export function splitSubagents(
  agents: readonly CodeSubagent[],
  subagentIds: readonly string[],
): { linked: Set<string>; unlinked: CodeSubagent[] } {
  const linked = new Set(subagentIds.map(subagentNameOf).filter(Boolean))
  return {
    linked,
    unlinked: agents.filter((agent) => !linked.has(agent.name)),
  }
}

/**
 * Joins two adjacent windows. `earlier` sits directly before `later`.
 *
 * Shared, because a transcript pages exactly as a session does. 19 of the 1,012
 * transcripts here run past 1 MB and the largest is 5.4 MB, so a load earlier
 * control is not decoration.
 */
export function joinWindows(earlier: SessionWindow, later: SessionWindow): SessionWindow {
  return {
    from: earlier.from,
    to: later.to,
    totalLines: later.totalLines || earlier.totalLines,
    lines: [...earlier.lines, ...later.lines],
    hasEarlier: earlier.hasEarlier,
    skipped: earlier.skipped + later.skipped,
    truncatedTail: earlier.truncatedTail || later.truncatedTail,
    cappedByBytes: earlier.cappedByBytes || later.cappedByBytes,
  }
}
