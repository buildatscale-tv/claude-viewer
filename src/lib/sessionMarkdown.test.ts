// Fixtures are built by hand from the record shapes in the task list. Nothing
// here reads ~/.claude, because those records hold private content.

import { describe, expect, it, vi } from 'vitest'
import { sessionThread, toLines } from './codeData'
import {
  readSessionMarkdown,
  sessionFileName,
  sessionMarkdown,
  toolCallMarkdown,
  turnMarkdown,
} from './sessionMarkdown'
import type { CodeBlock, CodeRecord, CodeSession } from './codeTypes'
import type { CodeToolCall, SessionWindow } from './codeData'

const CWD = '/Users/alex/Development/orbit-api'

const base = (uuid: string, parentUuid: string | null, when: string) => ({
  uuid,
  parentUuid,
  timestamp: when,
  sessionId: '7d65a94d',
  cwd: CWD,
  version: '2.1.220',
  gitBranch: 'main',
})

const user = (uuid: string, parent: string | null, when: string, text: string): CodeRecord => ({
  ...base(uuid, parent, when),
  type: 'user',
  message: { role: 'user', content: text },
})

const assistant = (
  uuid: string,
  parent: string | null,
  when: string,
  content: CodeBlock[],
): CodeRecord => ({
  ...base(uuid, parent, when),
  type: 'assistant',
  message: { role: 'assistant', model: 'claude-opus-4-7', content },
})

/** A command holding a run of four backticks, which a three tick fence loses. */
const TICKY = 'printf "```` fenced ````" > /tmp/x'

const RECORDS: CodeRecord[] = [
  user('u1', null, '2026-07-14T09:12:20Z', 'Why is the pool exhausted?'),
  assistant('a1', 'u1', '2026-07-14T09:12:22Z', [
    { type: 'thinking', thinking: 'The pool size is probably five.' },
    { type: 'text', text: 'Let me look at the config.' },
  ]),
  assistant('a2', 'a1', '2026-07-14T09:12:25Z', [
    { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: TICKY } },
  ]),
  {
    ...base('u2', 'a2', '2026-07-14T09:12:26Z'),
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'pool: 5' }],
    },
  },
  {
    ...base('s1', 'u2', '2026-07-14T09:15:00Z'),
    type: 'system',
    subtype: 'compact_boundary',
    content: 'Context compacted',
    compactMetadata: { trigger: 'auto', preTokens: 148000 },
  },
  user('u3', 's1', '2026-07-14T09:16:00Z', 'Raise it to twenty.'),
  assistant('a3', 'u3', '2026-07-14T09:20:03Z', [{ type: 'text', text: 'Done, pool is 20 now.' }]),
]

const thread = (records: CodeRecord[] = RECORDS) => sessionThread(toLines(records))

const session = (fields: Partial<CodeSession> = {}) =>
  ({
    id: '7d65a94d',
    dir: '-Users-alex-Development-orbit-api',
    title: 'Fix the connection pool',
    titleSource: 'ai-title',
    first: '2026-07-14T09:12:20Z',
    last: '2026-07-14T09:20:03Z',
    ...fields,
  }) as CodeSession

describe('the session document', () => {
  const markdown = sessionMarkdown(session(), thread())

  it('opens with the title and the metadata block', () => {
    expect(markdown.startsWith('# Fix the connection pool\n')).toBe(true)
    expect(markdown).toContain(`- Project: ${CWD}`)
    expect(markdown).toContain('- Branch: main')
    expect(markdown).toContain('- Model: claude-opus-4-7')
    expect(markdown).toContain('- Date: 2026-07-14T09:12:20Z to 2026-07-14T09:20:03Z')
    expect(markdown).toContain('- Session: 7d65a94d')
  })

  it('writes one heading per turn, in file order', () => {
    expect(markdown.match(/^## (You|Claude)$/gm)).toEqual([
      '## You',
      '## Claude',
      '## Claude',
      '## You',
      '## Claude',
    ])
  })

  it('leaves thinking out, matching the claude.ai document', () => {
    expect(markdown).not.toContain('The pool size is probably five')
    expect(markdown).toContain('Let me look at the config.')
  })

  it('marks where the context was compacted', () => {
    expect(markdown).toContain('_Context compacted here._')
  })

  it('names a session that carries no title record', () => {
    const untitled = sessionMarkdown(session({ title: '', titleSource: 'none' }), thread())
    expect(untitled.startsWith('# Untitled session\n')).toBe(true)
  })

  it('drops a metadata line rather than inventing a value', () => {
    // No record carries a cwd, and the folder name is a lossy encoding of one,
    // so the project line has to be absent rather than decoded.
    const bare = sessionMarkdown(
      session({ first: null, last: null }),
      thread([{ type: 'user', uuid: 'u1', message: { role: 'user', content: 'hello' } }]),
    )
    expect(bare).not.toContain('- Project:')
    expect(bare).not.toContain('- Branch:')
    expect(bare).not.toContain('- Date:')
    expect(bare).toContain('- Session: 7d65a94d')
  })

  it('writes one date when the session opened and closed on one moment', () => {
    const single = sessionMarkdown(session({ last: '2026-07-14T09:12:20Z' }), thread())
    expect(single).toContain('- Date: 2026-07-14T09:12:20Z\n')
  })
})

describe('a tool call in the document', () => {
  const markdown = sessionMarkdown(session(), thread())

  it('becomes a fenced block labelled with the tool name', () => {
    expect(markdown).toContain('**Bash**')
    expect(markdown).toMatch(/^`{4,}Bash$/m)
    expect(markdown).toContain('"command"')
  })

  it('opens a fence longer than the longest backtick run in the body', () => {
    // The command holds a run of four, so a four tick fence would close early.
    const fence = /^(`{3,})Bash$/m.exec(markdown)
    expect(fence?.[1]).toBe('`````')
    expect(markdown).toContain('`````\n')
  })

  it('leaves the tool result out, the same way the copy of a message does', () => {
    expect(markdown).not.toContain('pool: 5')
  })

  it('names a tool it has never heard of rather than dropping the call', () => {
    const odd = toolCallMarkdown({
      id: 'toolu_2',
      name: 'mcp__example__batch_design',
      input: { operations: [] },
      line: 0,
      result: null,
    } as CodeToolCall)
    expect(odd).toContain('**mcp__example__batch_design**')
    expect(odd).toContain('```mcp__example__batch_design')
  })
})

describe('copying one message', () => {
  const items = thread().items
  const turns = items.flatMap((item) => (item.kind === 'turn' ? [item.turn] : []))

  it('copies that message and not the turn around it', () => {
    const toolTurn = turns.find((turn) => turn.toolCalls.length)
    const text = turnMarkdown(toolTurn!)
    expect(text).toContain('**Bash**')
    // The prompt above it, the reply beside it, and the result below it are all
    // other records. None of them belong in a copy of this one.
    expect(text).not.toContain('Why is the pool exhausted?')
    expect(text).not.toContain('Let me look at the config.')
    expect(text).not.toContain('pool: 5')
  })

  it('carries no speaker heading, so it pastes as the words themselves', () => {
    expect(turnMarkdown(turns[0])).toBe('Why is the pool exhausted?')
  })

  it('names an image rather than pasting its bytes', () => {
    const withImage = thread([
      {
        type: 'user',
        uuid: 'u1',
        message: {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
            { type: 'text', text: 'What is this?' },
          ],
        },
      },
    ])
    const text = turnMarkdown(
      withImage.items.flatMap((item) => (item.kind === 'turn' ? [item.turn] : []))[0],
    )
    expect(text).toContain('_(image, image/png)_')
    expect(text).not.toContain('AAAA')
  })
})

describe('the whole session download', () => {
  it('reads every line rather than the window on screen', async () => {
    const lines = toLines(RECORDS)
    const window: SessionWindow = {
      from: 0,
      to: lines.length,
      totalLines: lines.length,
      lines,
      hasEarlier: false,
      skipped: 0,
      truncatedTail: false,
      cappedByBytes: false,
    }
    const readAll = vi.fn(async (onProgress?: (done: number, total: number) => void) => {
      onProgress?.(lines.length, lines.length)
      return window
    })
    const onProgress = vi.fn()

    const markdown = await readSessionMarkdown(session(), { readAll }, onProgress)

    expect(readAll).toHaveBeenCalledOnce()
    expect(onProgress).toHaveBeenCalledWith(RECORDS.length, RECORDS.length)
    // The first turn is the one pagination holds back, so it proves the point.
    expect(markdown).toContain('Why is the pool exhausted?')
    expect(markdown).toContain('Done, pool is 20 now.')
  })
})

describe('the file name', () => {
  it('joins the date and the title, matching a conversation download', () => {
    expect(sessionFileName(session())).toBe('2026-07-14-fix-the-connection-pool.md')
  })

  it('falls back to the id when the session has no title', () => {
    expect(sessionFileName(session({ title: '' }))).toBe('2026-07-14-7d65a94d.md')
  })

  it('says undated rather than guessing at a date', () => {
    expect(sessionFileName(session({ first: null }))).toBe('undated-fix-the-connection-pool.md')
  })
})
