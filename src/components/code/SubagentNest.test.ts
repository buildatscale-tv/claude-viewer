// The two rules the subagent views are built on, both of which are easy to get
// wrong in a way that looks right on screen.
//
// The names come from the archive on this machine, measured rather than
// invented: 1,012 transcripts, of which 911 are plain and 101 name a kind.

import { describe, expect, it } from 'vitest'
import type { CodeRecord, CodeSubagent } from '@/lib/codeTypes'
import { joinWindows, nestedAgentIds, splitSubagents, subagentKindOf } from './SubagentNest'
import { sessionThread, toLines, type SessionWindow } from '@/lib/codeData'

const agent = (name: string): CodeSubagent => ({
  name,
  size: 1024,
  mtime: 0,
  first: null,
  last: null,
})

describe('subagentKindOf', () => {
  it('calls a Task run a subagent run and claims nothing more', () => {
    expect(subagentKindOf('agent-a76148f')).toEqual({
      label: 'Subagent run',
      note: '',
      background: false,
    })
  })

  it('reads a long hex id as a plain run', () => {
    expect(subagentKindOf('agent-a683f766360ce3e75').background).toBe(false)
  })

  it('names each background kind and never implies a Task made it', () => {
    for (const [name, label] of [
      ['agent-aprompt_suggestion-636f32', 'Prompt suggestion'],
      ['agent-acompact-2f0a91', 'Compaction'],
      ['agent-aside_question-77b1cd', 'Side question'],
    ]) {
      const kind = subagentKindOf(name)
      expect(kind.label).toBe(label)
      expect(kind.background).toBe(true)
      expect(kind.note).not.toBe('')
      expect(kind.note.toLowerCase()).not.toContain('task call started')
    }
  })

  it('reads a kind this build has never seen', () => {
    const kind = subagentKindOf('agent-abackground_check-0f0f0f')
    expect(kind).toEqual({
      label: 'Background check',
      note: 'Claude Code ran this by itself. No Task call started it.',
      background: true,
    })
  })
})

describe('nestedAgentIds', () => {
  // Named `Agent`, not `Task`. Measured over 300 sessions here, `Agent` is the
  // more common of the two, so nothing may key off the name.
  const spawningCall: CodeRecord = {
    type: 'assistant',
    uuid: 'a1',
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { prompt: 'audit' } }],
    },
  }
  const answered: CodeRecord = {
    type: 'user',
    uuid: 'u1',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }],
    },
    toolUseResult: { agentId: 'a76148f' },
  }
  // A result whose call sits above the window, so no control is drawn for it.
  const callless: CodeRecord = {
    type: 'user',
    uuid: 'u2',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_gone', content: 'done' }],
    },
    toolUseResult: { agentId: 'b920e41' },
  }

  it('names only the calls that will draw a control', () => {
    const thread = sessionThread(toLines([spawningCall, answered, callless]))
    expect(nestedAgentIds(thread)).toEqual(['a76148f'])
    // The wider list the summary keeps is what makes the narrower one needed.
    expect(thread.summary.subagentIds).toEqual(['a76148f', 'b920e41'])
  })

  it('leaves a transcript whose call is above the window in the session list', () => {
    const thread = sessionThread(toLines([callless]))
    const { unlinked } = splitSubagents([agent('agent-b920e41')], nestedAgentIds(thread))
    expect(unlinked.map((found) => found.name)).toEqual(['agent-b920e41'])
  })

  it('is empty for a thread that has not loaded', () => {
    expect(nestedAgentIds(null)).toEqual([])
  })
})

describe('splitSubagents', () => {
  // The summary holds bare ids and the listing holds stems. Comparing the two
  // without subagentNameOf misses every time and lists everything as unlinked,
  // which is the defect this test exists to catch.
  it('matches a bare agent id against a file stem', () => {
    const { linked, unlinked } = splitSubagents([agent('agent-a76148f')], ['a76148f'])
    expect([...linked]).toEqual(['agent-a76148f'])
    expect(unlinked).toEqual([])
  })

  it('keeps a transcript nothing in the window names', () => {
    const { unlinked } = splitSubagents(
      [agent('agent-a76148f'), agent('agent-b920e41'), agent('agent-acompact-2f0a91')],
      ['a76148f'],
    )
    expect(unlinked.map((found) => found.name)).toEqual(['agent-b920e41', 'agent-acompact-2f0a91'])
  })

  it('lists every transcript when no call names one', () => {
    const agents = [agent('agent-a1'), agent('agent-a2')]
    expect(splitSubagents(agents, []).unlinked).toHaveLength(2)
  })

  it('drops an id that could never be a file name', () => {
    const { linked } = splitSubagents([agent('agent-a76148f')], ['../../etc/passwd', ''])
    expect(linked.size).toBe(0)
  })
})

describe('joinWindows', () => {
  const window = (from: number, to: number, extra: Partial<SessionWindow> = {}): SessionWindow => ({
    from,
    to,
    totalLines: 10,
    lines: [],
    hasEarlier: from > 0,
    skipped: 0,
    truncatedTail: false,
    cappedByBytes: false,
    ...extra,
  })

  it('spans both windows and keeps the earlier reach', () => {
    const joined = joinWindows(window(2, 5), window(5, 9))
    expect([joined.from, joined.to]).toEqual([2, 9])
    expect(joined.hasEarlier).toBe(true)
  })

  it('carries a flag set on either side', () => {
    const joined = joinWindows(window(0, 5, { skipped: 2 }), window(5, 9, { truncatedTail: true }))
    expect(joined.skipped).toBe(2)
    expect(joined.truncatedTail).toBe(true)
    expect(joined.hasEarlier).toBe(false)
  })
})
