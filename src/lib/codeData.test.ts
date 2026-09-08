// Fixtures are built by hand from the record shapes in the task list. Nothing
// here reads ~/.claude, because those records hold private content.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_WINDOW_RECORDS,
  FULL_FILE_CEILING,
  SessionReader,
  blocksOf,
  classifyBlock,
  classifyRecord,
  digestOf,
  fetchSubagents,
  fetchToolResult,
  parseRecord,
  persistedOutputOf,
  sessionStats,
  sessionThread,
  subagentIdOf,
  subagentName,
  subagentNameOf,
  subagentUrl,
  sublinesUrl,
  threadOf,
  toLines,
  toolResultName,
  toolResultText,
  toolResultUrl,
} from './codeData'
import type { CodeBlock, CodeRecord, CodeSession, CodeSubagent } from './codeTypes'

// Fixture builders

let clock = Date.UTC(2026, 7, 15, 9, 0, 0)

function stamp(): string {
  clock += 1000
  return new Date(clock).toISOString()
}

const base = (uuid: string, parentUuid: string | null) => ({
  uuid,
  parentUuid,
  timestamp: stamp(),
  sessionId: 'sess-1',
  cwd: '/Users/alex/Development/orbit-api',
  version: '2.1.0',
  gitBranch: 'main',
  userType: 'external',
  isSidechain: false,
})

function userTurn(uuid: string, parentUuid: string | null, text: string): CodeRecord {
  return { ...base(uuid, parentUuid), type: 'user', message: { role: 'user', content: text } }
}

function assistantTurn(
  uuid: string,
  parentUuid: string | null,
  content: CodeBlock[],
  message: Record<string, unknown> = {},
): CodeRecord {
  return {
    ...base(uuid, parentUuid),
    type: 'assistant',
    requestId: `req-${uuid}`,
    message: {
      id: `msg-${uuid}`,
      role: 'assistant',
      model: 'claude-opus-4-5-20251101',
      content,
      ...message,
    },
  }
}

/** A tool result arrives as a user record whose only block is the result. */
function toolResultRecord(
  uuid: string,
  parentUuid: string,
  toolUseId: string,
  text: string,
  extra: Record<string, unknown> = {},
): CodeRecord {
  return {
    ...base(uuid, parentUuid),
    type: 'user',
    toolUseResult: { stdout: text, exitCode: 0 },
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text, is_error: false }],
    },
    ...extra,
  }
}

const toolUse = (id: string, name: string, input: unknown): CodeBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
})

const usage = (input: number, output: number, read = 0, creation = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: creation,
  service_tier: 'standard',
})

/** The session used by most of the folding tests. */
function conversationFixture(): CodeRecord[] {
  return [
    { type: 'permission-mode', permissionMode: 'default', sessionId: 'sess-1' },
    { type: 'ai-title', aiTitle: 'Wire the health check', sessionId: 'sess-1' },
    userTurn('u1', null, 'Add a health check endpoint.'),
    assistantTurn(
      'a1',
      'u1',
      [
        { type: 'thinking', thinking: 'The router is in server.ts.', signature: 'sig' },
        { type: 'text', text: 'I will read the router first.' },
        toolUse('toolu_1', 'Read', { file_path: '/srv/server.ts', limit: 40 }),
      ],
      { usage: usage(1200, 340, 8000, 500) },
    ),
    toolResultRecord('u2', 'a1', 'toolu_1', 'export const app = express()'),
    {
      ...base('p1', 'a1'),
      type: 'progress',
      data: { streaming: true },
      toolUseID: 'toolu_1',
    },
    assistantTurn(
      'a2',
      'u2',
      [
        { type: 'text', text: 'Adding the route now.' },
        toolUse('toolu_2', 'Edit', { file_path: '/srv/server.ts', old_string: 'a', new_string: 'b' }),
        toolUse('toolu_3', 'Bash', { command: 'npm test' }),
      ],
      { usage: usage(1400, 210) },
    ),
    toolResultRecord('u3', 'a2', 'toolu_2', 'The file has been updated.'),
    {
      ...base('at1', 'u3'),
      type: 'attachment',
      attachment: { type: 'hook_success', hookName: 'format', exitCode: 0 },
    },
    { ...base('s1', 'u3'), type: 'system', subtype: 'turn_duration', durationMs: 4200 },
    assistantTurn('a3', 'u3', [{ type: 'text', text: 'Done.' }], { usage: usage(1500, 90) }),
  ]
}

const threadOfRecords = (records: CodeRecord[], partial = false) =>
  sessionThread(toLines(records), { partial })

// Classifying

describe('classifyRecord', () => {
  it('names every known record type', () => {
    expect(classifyRecord({ type: 'user' }).kind).toBe('user')
    expect(classifyRecord({ type: 'assistant' }).kind).toBe('assistant')
    expect(classifyRecord({ type: 'progress' }).kind).toBe('progress')
    expect(classifyRecord({ type: 'attachment' }).kind).toBe('attachment')
    expect(classifyRecord({ type: 'mode', mode: 'plan' }).kind).toBe('meta')
    expect(classifyRecord({ type: 'file-history-snapshot' }).kind).toBe('meta')
  })

  it('passes an unfamiliar type through instead of throwing', () => {
    const classified = classifyRecord({ type: 'sub-agent-handoff', payload: 1 })
    expect(classified.kind).toBe('unknown')
    if (classified.kind !== 'unknown') throw new Error('narrowing failed')
    expect(classified.type).toBe('sub-agent-handoff')
    expect(classified.record.payload).toBe(1)
  })

  it('reads a title from either record that carries one', () => {
    const ai = classifyRecord({ type: 'ai-title', aiTitle: ' Fix the build ' })
    expect(ai).toMatchObject({ kind: 'title', source: 'ai-title', title: 'Fix the build' })
    const summary = classifyRecord({ type: 'summary', summary: 'Fix the build' })
    expect(summary).toMatchObject({ kind: 'title', source: 'summary' })
  })
})

describe('classifyBlock', () => {
  it('passes an unfamiliar block type through with its raw JSON', () => {
    const block = classifyBlock({ type: 'server_tool_use', name: 'web_search', extra: 7 })
    expect(block.kind).toBe('unknown')
    if (block.kind !== 'unknown') throw new Error('narrowing failed')
    expect(block.type).toBe('server_tool_use')
    expect(block.raw.extra).toBe(7)
  })

  it('reads an inline image', () => {
    const block = classifyBlock({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAA' },
    })
    expect(block).toMatchObject({ kind: 'image', mediaType: 'image/png', data: 'AAA' })
  })
})

describe('blocksOf', () => {
  it('accepts a plain string, which is how a typed prompt is stored', () => {
    expect(blocksOf('hello')).toEqual([
      { kind: 'text', text: 'hello', raw: { type: 'text', text: 'hello' } },
    ])
  })

  it('accepts an array and drops a null entry', () => {
    const blocks = blocksOf([{ type: 'text', text: 'a' }, null as unknown as CodeBlock])
    expect(blocks).toHaveLength(1)
  })

  it('gives nothing for a missing content field', () => {
    expect(blocksOf(undefined)).toEqual([])
  })
})

describe('persistedOutputOf', () => {
  it('reads the structured form and keeps only the file name', () => {
    const record = toolResultRecord('u1', 'a1', 'toolu_1', 'a truncated preview', {
      toolUseResult: {
        stdout: 'a truncated preview',
        stderr: '',
        interrupted: false,
        isImage: false,
        noOutputExpected: false,
        persistedOutputPath:
          '/Users/alex/.claude/projects/-Users-alex-x/97cc1c4c/tool-results/bkl83hgd2.txt',
        persistedOutputSize: 804910,
      },
    })
    expect(persistedOutputOf(record)).toEqual({
      name: 'bkl83hgd2.txt',
      size: 804910,
      characters: null,
    })
  })

  it('reads the scalar form, including an mcp tool name', () => {
    const record = toolResultRecord('u1', 'a1', 'toolu_1', 'see the file', {
      toolUseResult:
        'Error: result (93,556 characters across 2,594 lines) exceeds maximum allowed tokens. ' +
        'Output has been saved to /Users/alex/.claude/projects/-Users-alex-x/97cc1c4c/' +
        'tool-results/mcp-trello-get_cards_by_list_id-1785870189932.txt.',
    })
    expect(persistedOutputOf(record)).toEqual({
      name: 'mcp-trello-get_cards_by_list_id-1785870189932.txt',
      size: null,
      characters: 93556,
    })
  })

  it('gives nothing for a result that overflowed nowhere', () => {
    expect(persistedOutputOf(toolResultRecord('u1', 'a1', 'toolu_1', 'short'))).toBeNull()
    expect(persistedOutputOf({ type: 'user' })).toBeNull()
    expect(persistedOutputOf({ type: 'user', toolUseResult: 'plain output, no file' })).toBeNull()
    expect(persistedOutputOf({ type: 'user', toolUseResult: { stdout: 'ok' } })).toBeNull()
  })

  it('refuses a path that tries to leave the tool-results folder', () => {
    expect(
      persistedOutputOf({
        type: 'user',
        toolUseResult: { persistedOutputPath: '/x/tool-results/../../../.claude.json' },
      }),
    ).toBeNull()
    expect(
      persistedOutputOf({
        type: 'user',
        toolUseResult: { persistedOutputPath: '/x/tool-results/..%2fsettings.txt' },
      }),
    ).toBeNull()
  })

  it('hangs the sidecar off the call it belongs to', () => {
    const records = [
      assistantTurn('a1', null, [toolUse('toolu_1', 'Bash', { command: 'find /' })]),
      toolResultRecord('u1', 'a1', 'toolu_1', 'a truncated preview', {
        toolUseResult: {
          stdout: 'a truncated preview',
          persistedOutputPath: '/tmp/x/tool-results/toolu_1.txt',
          persistedOutputSize: 18770,
        },
      }),
    ]
    const { items } = threadOfRecords(records)
    const a1 = items[0]
    if (a1.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.toolCalls[0].result?.persisted).toEqual({
      name: 'toolu_1.txt',
      size: 18770,
      characters: null,
    })
  })

  it('claims no sidecar when one record carries two results', () => {
    // `toolUseResult` is one field, so there is no way to say which result the
    // sidecar belongs to. Better to offer none than to label both wrongly.
    const records = [
      assistantTurn('a1', null, [toolUse('toolu_1', 'Bash', {}), toolUse('toolu_2', 'Bash', {})]),
      {
        ...base('u1', 'a1'),
        type: 'user',
        toolUseResult: { persistedOutputPath: '/tmp/x/tool-results/toolu_1.txt' },
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_1', content: 'one' },
            { type: 'tool_result', tool_use_id: 'toolu_2', content: 'two' },
          ],
        },
      } as CodeRecord,
    ]
    const { items } = threadOfRecords(records)
    const a1 = items[0]
    if (a1.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.toolCalls[0].result?.persisted).toBeNull()
    expect(a1.turn.toolCalls[1].result?.persisted).toBeNull()
  })
})

describe('toolResultName and toolResultUrl', () => {
  it('takes the last segment and never the path around it', () => {
    expect(toolResultName('/Users/alex/.claude/x/tool-results/toolu_9.txt')).toBe('toolu_9.txt')
    expect(toolResultName('C:\\Users\\alex\\tool-results\\toolu_9.txt')).toBe('toolu_9.txt')
    expect(toolResultName('toolu_9.txt')).toBe('toolu_9.txt')
  })

  it('refuses anything that is not a plain txt file name', () => {
    expect(toolResultName('../../.claude.json')).toBe('')
    expect(toolResultName('settings.json')).toBe('')
    expect(toolResultName('toolu_9')).toBe('')
    expect(toolResultName('has space.txt')).toBe('')
    expect(toolResultName('')).toBe('')
  })

  it('builds a url from the file name alone', () => {
    const url = toolResultUrl('-Users-alex--toolbox', '97cc1c4c', '/x/tool-results/a-1.txt')
    expect(url).toBe('/api/cc/tool-result/-Users-alex--toolbox/97cc1c4c/a-1.txt')
  })

  it('refuses to send a request it knows will be turned down', async () => {
    await expect(fetchToolResult('dir', 'id', '../settings.json')).rejects.toThrow(
      'is not a tool result file name',
    )
  })
})

// H5 and H6, subagent transcripts

describe('subagentName', () => {
  it('accepts both id lengths the archive holds', () => {
    // Measured over 1,010 transcripts: stems of 7, 15, 17, 25 and 31 characters.
    expect(subagentName('agent-a76148f')).toBe('agent-a76148f')
    expect(subagentName('agent-af73a5b4a66c9a6b8')).toBe('agent-af73a5b4a66c9a6b8')
    expect(subagentName('agent-a76148f.jsonl')).toBe('agent-a76148f')
    expect(subagentName('/x/subagents/agent-a76148f.jsonl')).toBe('agent-a76148f')
  })

  it('refuses anything outside the shape', () => {
    expect(subagentName('../../.claude.json')).toBe('')
    expect(subagentName('agent-../settings')).toBe('')
    expect(subagentName('97cc1c4c-8ba5-4149')).toBe('')
    expect(subagentName('agent-')).toBe('')
    expect(subagentName('')).toBe('')
  })

  it('builds the file stem from the bare id a record carries', () => {
    expect(subagentNameOf('a76148f')).toBe('agent-a76148f')
    // A record that somehow carried a path gives nothing, not a URL.
    expect(subagentNameOf('../../../.claude.json')).toBe('')
  })

  it('builds urls from the stem alone', () => {
    expect(subagentUrl('dir', 'sess', 'agent-a76148f')).toBe(
      '/api/cc/subagent/dir/sess/agent-a76148f.jsonl',
    )
    expect(sublinesUrl('dir', 'sess', '/x/subagents/agent-a76148f.jsonl')).toBe(
      '/api/cc/sublines/dir/sess/agent-a76148f',
    )
  })
})

describe('subagentIdOf', () => {
  it('reads the id off the record that carried the Task result', () => {
    // The shape measured in the archive: the bare id, with no agent- prefix.
    const record = toolResultRecord('u1', 'a1', 'toolu_1', 'the subagent finished', {
      toolUseResult: {
        status: 'completed',
        agentId: 'a0201821f7ff7358c',
        totalTokens: 48210,
        totalToolUseCount: 9,
      },
    })
    expect(subagentIdOf(record)).toBe('a0201821f7ff7358c')
    expect(subagentNameOf(subagentIdOf(record))).toBe('agent-a0201821f7ff7358c')
  })

  it('gives nothing when the result names no agent', () => {
    expect(subagentIdOf(toolResultRecord('u1', 'a1', 'toolu_1', 'plain'))).toBe('')
    expect(subagentIdOf({ type: 'user' })).toBe('')
    expect(subagentIdOf({ type: 'user', toolUseResult: 'a string result' })).toBe('')
  })

  it('hangs the transcript off the Task call and lists it on the session', () => {
    const records = [
      assistantTurn('a1', null, [
        toolUse('toolu_1', 'Task', { subagent_type: 'Explore', description: 'find the router' }),
        toolUse('toolu_2', 'Bash', { command: 'ls' }),
      ]),
      toolResultRecord('u1', 'a1', 'toolu_1', 'the subagent finished', {
        toolUseResult: { status: 'completed', agentId: 'a21143a' },
      }),
      toolResultRecord('u2', 'u1', 'toolu_2', 'a file listing'),
    ]
    const { items, summary } = threadOfRecords(records)
    const a1 = items[0]
    if (a1.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.toolCalls[0].subagentId).toBe('a21143a')
    // A Bash call never produces one, and must not inherit the one above it.
    expect(a1.turn.toolCalls[1].subagentId).toBe('')
    expect(summary.subagentIds).toEqual(['a21143a'])
  })

  it('leaves a Task call empty when its result names no agent', () => {
    // 21 of 87 Task calls in the sample carried no agentId, so a view must not
    // assume a Task always has a transcript behind it.
    const records = [
      assistantTurn('a1', null, [toolUse('toolu_1', 'Task', { subagent_type: 'Explore' })]),
      toolResultRecord('u1', 'a1', 'toolu_1', 'the subagent was interrupted'),
    ]
    const { items, summary } = threadOfRecords(records)
    const a1 = items[0]
    if (a1.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.toolCalls[0].subagentId).toBe('')
    expect(summary.subagentIds).toEqual([])
  })
})

describe('toolResultText', () => {
  it('reads a string result and an array of text parts', () => {
    expect(toolResultText('plain')).toBe('plain')
    expect(
      toolResultText([
        { type: 'text', text: 'one' },
        { type: 'text', text: 'two' },
      ]),
    ).toBe('one\ntwo')
  })
})

// C6 and C7, the fold

describe('sessionThread', () => {
  it('folds records into turns in file order', () => {
    const { items, summary } = threadOfRecords(conversationFixture())
    const turns = items.filter((item) => item.kind === 'turn')
    expect(turns.map((item) => (item.kind === 'turn' ? item.turn.uuid : ''))).toEqual([
      'u1',
      'a1',
      'a2',
      'a3',
    ])
    expect(summary.turns).toBe(4)
    expect(summary.userTurns).toBe(1)
    expect(summary.assistantTurns).toBe(3)
    expect(summary.title).toBe('Wire the health check')
    expect(summary.titleSource).toBe('ai-title')
    expect(summary.cwd).toBe('/Users/alex/Development/orbit-api')
  })

  it('attaches a tool call to the assistant turn that made it', () => {
    const { items } = threadOfRecords(conversationFixture())
    const a2 = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'a2')
    if (a2?.kind !== 'turn') throw new Error('a2 is missing')
    expect(a2.turn.toolCalls.map((call) => call.name)).toEqual(['Edit', 'Bash'])
    // A tool call is lifted out of the block list, so it draws once.
    expect(a2.turn.blocks.every((block) => block.kind !== 'tool_use')).toBe(true)
  })

  it('pairs a tool result to its call by tool_use_id', () => {
    const { items, summary } = threadOfRecords(conversationFixture())
    const a1 = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'a1')
    if (a1?.kind !== 'turn') throw new Error('a1 is missing')
    const read = a1.turn.toolCalls[0]
    expect(read.name).toBe('Read')
    expect(read.result?.toolUseId).toBe('toolu_1')
    expect(read.result?.text).toBe('export const app = express()')
    expect(read.result?.isError).toBe(false)
    // The structured field of the record that carried it rides along.
    expect(read.result?.structured).toEqual({ stdout: 'export const app = express()', exitCode: 0 })
    expect(read.result?.line).toBe(4)
    // Bash never answered, which is normal at the tail of a running session.
    expect(summary.toolCallsWithoutResult).toBe(1)
    expect(summary.toolResultsWithoutCall).toBe(0)
  })

  it('pairs out of order and across turns, never by position', () => {
    const records = [
      userTurn('u1', null, 'Run both.'),
      assistantTurn('a1', 'u1', [
        toolUse('toolu_a', 'Bash', { command: 'one' }),
        toolUse('toolu_b', 'Bash', { command: 'two' }),
      ]),
      toolResultRecord('u2', 'a1', 'toolu_b', 'second finished first'),
      toolResultRecord('u3', 'u2', 'toolu_a', 'first finished second'),
    ]
    const { items } = threadOfRecords(records)
    const a1 = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'a1')
    if (a1?.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.toolCalls[0].result?.text).toBe('first finished second')
    expect(a1.turn.toolCalls[1].result?.text).toBe('second finished first')
  })

  it('counts a result whose call is not in the window', () => {
    const records = [
      toolResultRecord('u1', 'a0', 'toolu_gone', 'output from before the window'),
      userTurn('u2', 'u1', 'Carry on.'),
    ]
    const { summary } = threadOfRecords(records, true)
    expect(summary.toolResultsWithoutCall).toBe(1)
  })

  it('does not draw a tool result carrier as a user turn', () => {
    const { items } = threadOfRecords(conversationFixture())
    const uuids = items.map((item) => (item.kind === 'turn' ? item.turn.uuid : item.kind))
    expect(uuids).not.toContain('u2')
    expect(uuids).not.toContain('u3')
  })

  it('keeps a user record that holds both a result and typed text', () => {
    const records = [
      assistantTurn('a1', null, [toolUse('toolu_1', 'Bash', { command: 'ls' })]),
      {
        ...base('u1', 'a1'),
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' },
            { type: 'text', text: 'Stop there.' },
          ],
        },
      } as CodeRecord,
    ]
    const { items } = threadOfRecords(records)
    const turn = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'u1')
    expect(turn).toBeTruthy()
  })

  it('hides a progress record and counts it', () => {
    const { items, summary } = threadOfRecords(conversationFixture())
    expect(summary.progressCount).toBe(1)
    expect(items.some((item) => item.kind === 'turn' && item.turn.uuid === 'p1')).toBe(false)
  })

  it('folds turn_duration into the turn above it', () => {
    const { items, summary } = threadOfRecords(conversationFixture())
    const a2 = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'a2')
    if (a2?.kind !== 'turn') throw new Error('a2 is missing')
    expect(a2.turn.durationMs).toBe(4200)
    expect(summary.systemCounts.turn_duration).toBe(1)
  })

  it('attaches an attachment record to the turn above it and counts it by type', () => {
    const { items, summary } = threadOfRecords(conversationFixture())
    const a2 = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'a2')
    if (a2?.kind !== 'turn') throw new Error('a2 is missing')
    expect(a2.turn.attachments.map((note) => note.attachmentType)).toEqual(['hook_success'])
    expect(summary.attachmentCounts.hook_success).toBe(1)
  })

  it('collects a bookkeeping record into the summary rather than drawing it', () => {
    const { items, summary } = threadOfRecords(conversationFixture())
    expect(summary.metaCounts['permission-mode']).toBe(1)
    expect(items).toHaveLength(4)
  })

  it('attaches an api_error to the turn it interrupted', () => {
    const records = [
      userTurn('u1', null, 'Try again.'),
      assistantTurn('a1', 'u1', [{ type: 'text', text: 'Working.' }]),
      {
        ...base('s1', 'a1'),
        type: 'system',
        subtype: 'api_error',
        level: 'error',
        error: { message: 'overloaded_error' },
        retryAttempt: 1,
      } as CodeRecord,
    ]
    const { items, summary } = threadOfRecords(records)
    const a1 = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'a1')
    if (a1?.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.errors[0].content).toBe('overloaded_error')
    expect(summary.systemCounts.api_error).toBe(1)
  })

  it('renders an unfamiliar record that carries a message, and still counts it', () => {
    const records = [
      userTurn('u1', null, 'Hello.'),
      {
        ...base('x1', 'u1'),
        type: 'sub-agent-turn',
        message: { role: 'assistant', content: [{ type: 'text', text: 'From a future release.' }] },
      } as CodeRecord,
      { type: 'brand-new-bookkeeping', value: 1 } as CodeRecord,
    ]
    const { items, summary } = threadOfRecords(records)
    expect(summary.unknownCounts['sub-agent-turn']).toBe(1)
    expect(summary.unknownCounts['brand-new-bookkeeping']).toBe(1)
    const drawn = items.find((item) => item.kind === 'turn' && item.turn.uuid === 'x1')
    if (drawn?.kind !== 'turn') throw new Error('the unfamiliar turn was dropped')
    expect(drawn.turn.role).toBe('assistant')
    // The bookkeeping record has no message, so it stays out of the list.
    expect(items).toHaveLength(2)
  })

  it('counts an unfamiliar block type and keeps it in the turn', () => {
    const records = [
      assistantTurn('a1', null, [
        { type: 'text', text: 'Searching.' },
        { type: 'server_tool_use', name: 'web_search', input: { query: 'x' } },
      ]),
    ]
    const { items, summary } = threadOfRecords(records)
    expect(summary.unknownBlockCounts.server_tool_use).toBe(1)
    const a1 = items[0]
    if (a1.kind !== 'turn') throw new Error('a1 is missing')
    expect(a1.turn.blocks.map((block) => block.kind)).toEqual(['text', 'unknown'])
  })
})

// C7, the parent chain

describe('the parent chain', () => {
  it('reports no gap on a whole session that runs unbroken', () => {
    const { summary } = threadOfRecords(conversationFixture())
    expect(summary.chainGaps).toEqual([])
  })

  it('reports a gap without reordering the records', () => {
    const records = [
      userTurn('u1', null, 'One.'),
      assistantTurn('a1', 'u1', [{ type: 'text', text: 'Two.' }]),
      userTurn('u2', 'missing-parent', 'Three.'),
    ]
    const { items, summary } = threadOfRecords(records)
    expect(summary.chainGaps).toEqual([
      { uuid: 'u2', parentUuid: 'missing-parent', line: 2, atCompactBoundary: false },
    ])
    // Order is the file's, not the chain's.
    expect(items.map((item) => (item.kind === 'turn' ? item.turn.uuid : ''))).toEqual([
      'u1',
      'a1',
      'u2',
    ])
  })

  it('does not call the window edge a gap', () => {
    const records = [
      userTurn('u9', 'a-line-above-the-window', 'Carry on.'),
      assistantTurn('a9', 'u9', [{ type: 'text', text: 'Fine.' }]),
    ]
    expect(threadOfRecords(records, true).summary.chainGaps).toEqual([])
    // The same records read as a whole session do carry a gap.
    expect(threadOfRecords(records, false).summary.chainGaps).toHaveLength(1)
  })

  it('marks a compact boundary and the gap that follows it', () => {
    const records = [
      userTurn('u1', null, 'Long session.'),
      assistantTurn('a1', 'u1', [{ type: 'text', text: 'Working.' }]),
      {
        ...base('c1', 'a1'),
        type: 'system',
        subtype: 'compact_boundary',
        content: 'Context compacted',
        isMeta: true,
        compactMetadata: { trigger: 'auto', preTokens: 154000 },
      } as CodeRecord,
      userTurn('u2', null, 'Continuing after the compaction.'),
    ]
    const { items, summary } = threadOfRecords(records)

    const divider = items.find((item) => item.kind === 'compact')
    if (divider?.kind !== 'compact') throw new Error('no compact divider')
    expect(divider.boundary.trigger).toBe('auto')
    expect(divider.boundary.preTokens).toBe(154000)
    expect(divider.boundary.line).toBe(2)

    expect(summary.compactBoundaries).toBe(1)
    // A second root after the boundary is the real gap, and it is reported
    // rather than closed.
    expect(summary.chainGaps).toEqual([
      { uuid: 'u2', parentUuid: null, line: 3, atCompactBoundary: true },
    ])
    expect(items.map((item) => item.kind)).toEqual(['turn', 'turn', 'compact', 'turn'])
  })
})

// C8, the totals

describe('sessionStats', () => {
  it('totals tokens, tools, models, branches and versions', () => {
    const stats = sessionStats(toLines(conversationFixture()))
    expect(stats.inputTokens).toBe(1200 + 1400 + 1500)
    expect(stats.outputTokens).toBe(340 + 210 + 90)
    expect(stats.cacheReadTokens).toBe(8000)
    expect(stats.cacheCreationTokens).toBe(500)
    expect(stats.totalTokens).toBe(4100 + 640)
    expect(stats.toolCallCount).toBe(3)
    expect(stats.toolCalls).toEqual([
      { name: 'Bash', count: 1 },
      { name: 'Edit', count: 1 },
      { name: 'Read', count: 1 },
    ])
    expect(stats.models).toEqual(['claude-opus-4-5-20251101'])
    expect(stats.branches).toEqual(['main'])
    expect(stats.versions).toEqual(['2.1.0'])
    expect(stats.activeMs).toBe(4200)
    expect(stats.assistantRecords).toBe(3)
    expect(stats.userRecords).toBe(3)
  })

  it('counts usage once when several records share a message id', () => {
    // Claude Code writes one record per block group. Measured over a 12 file
    // sample: 71 records repeated a message id, and the usage matched every
    // time. Summing them would multiply the total.
    const shared = { usage: usage(1000, 200) }
    const first = assistantTurn('a1', null, [{ type: 'text', text: 'Part one.' }], shared)
    const second = assistantTurn('a2', 'a1', [toolUse('toolu_1', 'Bash', {})], shared)
    second.message = { ...second.message, id: first.message?.id }

    const stats = sessionStats(toLines([first, second]))
    expect(stats.inputTokens).toBe(1000)
    expect(stats.outputTokens).toBe(200)
    expect(stats.toolCallCount).toBe(1)
  })

  it('keeps the cache figures out of the total', () => {
    const record = assistantTurn('a1', null, [{ type: 'text', text: 'x' }], {
      usage: usage(10, 5, 90000, 1000),
    })
    const stats = sessionStats(toLines([record]))
    expect(stats.totalTokens).toBe(15)
    expect(stats.cacheReadTokens).toBe(90000)
  })

  it('lists every model and branch it saw, in the order it saw them', () => {
    const first = assistantTurn('a1', null, [{ type: 'text', text: 'x' }])
    const second = assistantTurn('a2', 'a1', [{ type: 'text', text: 'y' }])
    second.message = { ...second.message, model: 'claude-haiku-4-5-20251001' }
    second.gitBranch = 'feature/health'
    second.version = '2.2.0'

    const stats = sessionStats(toLines([first, second]))
    expect(stats.models).toEqual(['claude-opus-4-5-20251101', 'claude-haiku-4-5-20251001'])
    expect(stats.branches).toEqual(['main', 'feature/health'])
    expect(stats.versions).toEqual(['2.1.0', '2.2.0'])
    expect(stats.spanMs).toBeGreaterThan(0)
  })

  it('survives a record with no usage and no message', () => {
    const stats = sessionStats(toLines([{ type: 'assistant' }, { type: 'bridge-session' }]))
    expect(stats.totalTokens).toBe(0)
    expect(stats.spanMs).toBeNull()
  })
})

// C10, a session being written right now

describe('parseRecord', () => {
  it('returns null for a partial line rather than throwing', () => {
    expect(parseRecord('{"type":"assistant","message":{"content":[{"type":"te')).toBeNull()
    expect(parseRecord('')).toBeNull()
    expect(parseRecord('   ')).toBeNull()
    // A bare array or string is not a record.
    expect(parseRecord('[1,2]')).toBeNull()
    expect(parseRecord('"text"')).toBeNull()
  })

  it('names a record that carries no type, so the passthrough can report it', () => {
    expect(parseRecord('{"uuid":"u1"}')).toEqual({ uuid: 'u1', type: '' })
  })
})

// C2, the catalog digest

describe('fetchSubagents', () => {
  it('reads the list', async () => {
    const agents = [{ name: 'agent-a76148f', size: 4096, mtime: 1, first: null, last: null }]
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ agents }))))
    expect(await fetchSubagents('dir', 'sess')).toEqual(agents)
  })

  it('treats a session with no subagents folder as having none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"not found"}', { status: 404 })))
    expect(await fetchSubagents('dir', 'sess')).toEqual([])
  })

  it('survives a body that carries no agents array', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
    expect(await fetchSubagents('dir', 'sess')).toEqual([])
  })
})

describe('digestOf', () => {
  it('moves when any field moves and holds still otherwise', () => {
    const one = JSON.stringify({ root: '/home/.claude', projects: [{ dir: 'a', bytes: 10 }] })
    const two = JSON.stringify({ root: '/home/.claude', projects: [{ dir: 'a', bytes: 11 }] })
    expect(digestOf(one)).toBe(digestOf(one))
    expect(digestOf(one)).not.toBe(digestOf(two))
    // A transposition has to move it too, which a plain sum would not.
    expect(digestOf('ab')).not.toBe(digestOf('ba'))
  })
})

// C3, C4, C5, reading through the endpoints

const encoder = new TextEncoder()

/** Builds a session file and the line index the server would return for it. */
function fileFixture(records: CodeRecord[], options: { trailingNewline?: boolean } = {}) {
  const body = records.map((record) => JSON.stringify(record)).join('\n')
  return fileFixtureFromText(options.trailingNewline === false ? body : `${body}\n`)
}

function fileFixtureFromText(text: string) {
  const bytes = encoder.encode(text)
  const lines: [number, number][] = []
  let start = 0
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0x0a) continue
    lines.push([start, i - start])
    start = i + 1
  }
  // A file that does not end in a newline still gets an entry for its last line.
  if (start < bytes.length) lines.push([start, bytes.length - start])
  return { bytes, index: { size: bytes.length, mtime: 1_760_000_000_000, lines } }
}

type Fixture = ReturnType<typeof fileFixtureFromText>

const sessionOf = (fixture: Fixture): CodeSession => ({
  id: '97cc1c4c-8ba5-4149-8fd1-77d608eb4760',
  dir: '-Users-alex-Development-orbit-api',
  size: fixture.index.size,
  mtime: fixture.index.mtime,
  title: 'Wire the health check',
  titleSource: 'ai-title',
  first: null,
  last: null,
  gitBranch: 'main',
  version: '2.1.0',
  hasToolResults: false,
  subagentCount: 0,
})

type ServerOptions = { ignoreRange?: boolean; size?: number }

/** Stands in for the server. Honours Range unless told to ignore it. */
function serve(fixture: Fixture, options: ServerOptions = {}) {
  const calls: { url: string; range: string | null }[] = []

  const stub = vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null
    calls.push({ url, range })

    if (url.startsWith('/api/cc/lines/') || url.startsWith('/api/cc/sublines/')) {
      const index = options.size ? { ...fixture.index, size: options.size } : fixture.index
      return new Response(JSON.stringify(index), { status: 200 })
    }
    if (range && !options.ignoreRange) {
      const match = /bytes=(\d+)-(\d+)/.exec(range)
      if (!match) return new Response('bad range', { status: 416 })
      const from = Number(match[1])
      const to = Number(match[2]) + 1
      return new Response(fixture.bytes.slice(from, to), { status: 206 })
    }
    return new Response(fixture.bytes.slice(), { status: 200 })
  })

  vi.stubGlobal('fetch', stub)
  // Only the two endpoints that serve bytes. Matching on the absence of
  // "/lines/" would count "/sublines/" as a byte request.
  const isBytes = (url: string) =>
    url.startsWith('/api/cc/session/') || url.startsWith('/api/cc/subagent/')
  return { calls, byteRequests: () => calls.filter((call) => isBytes(call.url)) }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SessionReader', () => {
  it('reads a window of lines in one Range request', async () => {
    const fixture = fileFixture(conversationFixture())
    const server = serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readLines(2, 6)
    expect(window.lines.map((line) => line.line)).toEqual([2, 3, 4, 5])
    expect(window.lines[0].record.uuid).toBe('u1')
    expect(window.hasEarlier).toBe(true)
    // One index request and one byte request, whatever the window holds.
    expect(server.byteRequests()).toHaveLength(1)
    expect(server.byteRequests()[0].range).toMatch(/^bytes=\d+-\d+$/)
  })

  it('covers the byte span of the window and no more', async () => {
    const fixture = fileFixture(conversationFixture())
    const server = serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    await reader.readLines(3, 5)
    const [from, to] = /bytes=(\d+)-(\d+)/.exec(server.byteRequests()[0].range ?? '')!.slice(1)
    const third = fixture.index.lines[3]
    const fourth = fixture.index.lines[4]
    expect(Number(from)).toBe(third[0])
    expect(Number(to)).toBe(fourth[0] + fourth[1] - 1)
  })

  it('reads the whole file in one pass through readAll', async () => {
    const records = conversationFixture()
    const fixture = fileFixture(records)
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readAll()
    expect(window.lines).toHaveLength(records.length)
    expect(window.from).toBe(0)
    expect(window.to).toBe(records.length)
    expect(window.hasEarlier).toBe(false)
  })

  it('opens on the tail and offers what sits above it', async () => {
    // Two hundred user turns, each with an assistant answer and a progress
    // record, so the window has to count conversation records rather than lines.
    const records: CodeRecord[] = []
    for (let i = 0; i < 200; i++) {
      records.push(userTurn(`u${i}`, i ? `a${i - 1}` : null, `Question ${i}.`))
      records.push(assistantTurn(`a${i}`, `u${i}`, [{ type: 'text', text: `Answer ${i}.` }]))
      records.push({ ...base(`p${i}`, `a${i}`), type: 'progress', data: {} })
    }
    const fixture = fileFixture(records)
    const server = serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const tail = await reader.readTail(20)
    const conversations = tail.lines.filter(
      (line) => line.record.type === 'user' || line.record.type === 'assistant',
    )
    expect(conversations).toHaveLength(20)
    expect(tail.lines.at(-1)?.record.uuid).toBe('p199')
    expect(tail.hasEarlier).toBe(true)
    expect(server.byteRequests()).toHaveLength(1)

    const earlier = await reader.readBefore(tail.from, 20)
    expect(earlier.to).toBe(tail.from)
    expect(
      earlier.lines.filter(
        (line) => line.record.type === 'user' || line.record.type === 'assistant',
      ),
    ).toHaveLength(20)
  })

  it('walks back further when the first guess holds too few records', async () => {
    // Nine bookkeeping records for every conversation record, so the four
    // lines per record guess falls well short and the reader has to extend.
    const records: CodeRecord[] = []
    for (let i = 0; i < 30; i++) {
      for (let n = 0; n < 9; n++) records.push({ type: 'file-history-snapshot', messageId: `m${i}` })
      records.push(userTurn(`u${i}`, i ? `u${i - 1}` : null, `Question ${i}.`))
    }
    const fixture = fileFixture(records)
    const server = serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const tail = await reader.readTail(10)
    expect(tail.lines.filter((line) => line.record.type === 'user')).toHaveLength(10)
    // More than one byte request, and still far short of one per line.
    expect(server.byteRequests().length).toBeGreaterThan(1)
    expect(server.byteRequests().length).toBeLessThan(6)
  })

  it('trims the head, not the tail, when the byte cap bites reading backwards', async () => {
    // Ten records of about a megabyte each, over the eight megabyte cap. The
    // window has to give up the earliest records, never the latest, or a load
    // earlier step leaves a hole under the window already on screen.
    const heavy = 'x'.repeat(1024 * 1024)
    const records = Array.from({ length: 10 }, (_, i) =>
      userTurn(`u${i}`, i ? `u${i - 1}` : null, `${i} ${heavy}`),
    )
    const fixture = fileFixture(records)
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const tail = await reader.readTail(10)
    expect(tail.to).toBe(10)
    expect(tail.from).toBeGreaterThan(0)
    expect(tail.cappedByBytes).toBe(true)
    expect(tail.lines.at(-1)?.record.uuid).toBe('u9')

    // The step above it starts where this one starts, leaving no gap.
    const earlier = await reader.readBefore(tail.from, 10)
    expect(earlier.to).toBe(tail.from)
  })

  it('stops at the top of the file without asking for a negative line', async () => {
    const fixture = fileFixture(conversationFixture())
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const all = await reader.readTail(DEFAULT_WINDOW_RECORDS)
    expect(all.from).toBe(0)
    expect(all.hasEarlier).toBe(false)
    expect(await reader.readBefore(0)).toMatchObject({ from: 0, to: 0, lines: [] })
  })

  it('skips a truncated final line in silence', async () => {
    const records = conversationFixture()
    const good = records.map((record) => JSON.stringify(record)).join('\n')
    const fixture = fileFixtureFromText(`${good}\n{"type":"assistant","message":{"cont`)
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readAll()
    expect(window.lines).toHaveLength(records.length)
    expect(window.truncatedTail).toBe(true)
    // A session being written is not corruption, so nothing is counted as lost.
    expect(window.skipped).toBe(0)
    expect(threadOf(window).summary.skippedLines).toBe(0)
    expect(threadOf(window).summary.truncatedTail).toBe(true)
  })

  it('counts a damaged line in the middle, which is not the same thing', async () => {
    const records = conversationFixture()
    const text = records.map((record) => JSON.stringify(record))
    text.splice(4, 0, '{"type":"assistant" oh dear')
    const fixture = fileFixtureFromText(`${text.join('\n')}\n`)
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readAll()
    expect(window.skipped).toBe(1)
    expect(window.truncatedTail).toBe(false)
  })

  it('reads a file with no trailing newline', async () => {
    const records = conversationFixture()
    const fixture = fileFixture(records, { trailingNewline: false })
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readAll()
    expect(window.lines).toHaveLength(records.length)
    expect(window.lines.at(-1)?.record.uuid).toBe('a3')
  })

  it('keeps byte offsets right across a multi byte character', async () => {
    const records = [
      userTurn('u1', null, 'A curly apostrophe: it’s here, and an en dash – too.'),
      assistantTurn('a1', 'u1', [{ type: 'text', text: 'Café — 日本語.' }]),
      userTurn('u2', 'a1', 'Plain.'),
    ]
    const fixture = fileFixture(records)
    serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readLines(1, 3)
    expect(window.lines[0].record.uuid).toBe('a1')
    expect(window.lines[1].record.uuid).toBe('u2')
  })

  it('falls back to the whole file when the server ignores Range', async () => {
    const records = [
      userTurn('u1', null, 'Café — first.'),
      assistantTurn('a1', 'u1', [{ type: 'text', text: 'Second.' }]),
    ]
    const fixture = fileFixture(records)
    serve(fixture, { ignoreRange: true })
    const reader = new SessionReader(sessionOf(fixture))

    const window = await reader.readLines(1, 2)
    expect(reader.usingFallback).toBe(true)
    // Byte offsets are sliced out of the bytes, not out of a decoded string, so
    // the multi byte characters on the line above do not shift the window.
    expect(window.lines[0].record.uuid).toBe('a1')
  })

  it('refuses the whole file fallback above the size ceiling, and says why', async () => {
    const fixture = fileFixture(conversationFixture())
    const oversize = FULL_FILE_CEILING + 1
    serve(fixture, { ignoreRange: true, size: oversize })
    const reader = new SessionReader({ ...sessionOf(fixture), size: oversize })

    await expect(reader.readLines(0, 2)).rejects.toThrow(/Range/)
    await expect(reader.readLines(0, 2)).rejects.toThrow(/ceiling/)
  })

  it('reads a subagent transcript through the subagent endpoints', async () => {
    // Same record shapes, same fold, different pair of URLs. Every record in a
    // transcript carries isSidechain: true and the agentId of its own file.
    const records = conversationFixture().map((record) =>
      record.uuid ? { ...record, isSidechain: true, agentId: 'a76148f' } : record,
    )
    const fixture = fileFixture(records)
    const server = serve(fixture)
    const agent: CodeSubagent = {
      name: 'agent-a76148f',
      size: fixture.index.size,
      mtime: fixture.index.mtime,
      first: null,
      last: null,
    }
    const reader = new SessionReader({ ...sessionOf(fixture), subagentCount: 1 }, agent)

    const window = await reader.readAll()
    expect(reader.subagent?.name).toBe('agent-a76148f')
    expect(window.lines).toHaveLength(records.length)

    const urls = server.calls.map((call) => call.url)
    expect(urls[0]).toBe('/api/cc/sublines/-Users-alex-Development-orbit-api/97cc1c4c-8ba5-4149-8fd1-77d608eb4760/agent-a76148f')
    expect(server.byteRequests()[0].url).toBe(
      '/api/cc/subagent/-Users-alex-Development-orbit-api/97cc1c4c-8ba5-4149-8fd1-77d608eb4760/agent-a76148f.jsonl',
    )
    // Nothing reached the plain session endpoints.
    expect(urls.some((url) => url.startsWith('/api/cc/session/'))).toBe(false)
    expect(urls.some((url) => url.startsWith('/api/cc/lines/'))).toBe(false)

    // The fold is the same one, so a transcript gets turns and totals for free.
    const thread = threadOf(window)
    expect(thread.summary.turns).toBe(4)
    expect(thread.items.every((item) => item.kind !== 'turn' || item.turn.isSidechain)).toBe(true)
    expect(sessionStats(window.lines).toolCallCount).toBe(3)
  })

  it('paginates a transcript the same way it paginates a session', async () => {
    const records: CodeRecord[] = []
    for (let i = 0; i < 40; i++) {
      records.push({ ...userTurn(`u${i}`, i ? `a${i - 1}` : null, `Step ${i}.`), isSidechain: true })
      records.push({
        ...assistantTurn(`a${i}`, `u${i}`, [{ type: 'text', text: `Done ${i}.` }]),
        isSidechain: true,
      })
    }
    const fixture = fileFixture(records)
    const server = serve(fixture)
    const agent: CodeSubagent = {
      name: 'agent-af73a5b4a66c9a6b8',
      size: fixture.index.size,
      mtime: fixture.index.mtime,
      first: null,
      last: null,
    }
    const reader = new SessionReader(sessionOf(fixture), agent)

    const tail = await reader.readTail(10)
    expect(tail.lines).toHaveLength(10)
    expect(tail.hasEarlier).toBe(true)
    expect(server.byteRequests()).toHaveLength(1)
    const earlier = await reader.readBefore(tail.from, 10)
    expect(earlier.to).toBe(tail.from)
  })

  it('reads the session itself when no transcript is given', async () => {
    const fixture = fileFixture(conversationFixture())
    const server = serve(fixture)
    const reader = new SessionReader(sessionOf(fixture))
    await reader.readLines(0, 2)
    expect(reader.subagent).toBeNull()
    expect(server.calls[0].url.startsWith('/api/cc/lines/')).toBe(true)
    expect(server.byteRequests()[0].url.startsWith('/api/cc/session/')).toBe(true)
  })

  it('reuses the line index after the first open is aborted', async () => {
    // React Strict Mode aborts the first mount. The index fetch is shared, so
    // that abort must not poison the reader the remount reuses.
    const fixture = fileFixture(conversationFixture())
    let releaseIndex!: () => void
    const indexReady = new Promise<void>((resolve) => {
      releaseIndex = resolve
    })
    let indexCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.startsWith('/api/cc/lines/')) {
          indexCalls++
          await indexReady
          return new Response(JSON.stringify(fixture.index), { status: 200 })
        }
        const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null
        if (range) {
          const match = /bytes=(\d+)-(\d+)/.exec(range)
          if (!match) return new Response('bad range', { status: 416 })
          const from = Number(match[1])
          const to = Number(match[2]) + 1
          return new Response(fixture.bytes.slice(from, to), { status: 206 })
        }
        return new Response(fixture.bytes.slice(), { status: 200 })
      }),
    )

    const reader = new SessionReader(sessionOf(fixture))
    const first = new AbortController()
    const pending = reader.readTail(DEFAULT_WINDOW_RECORDS, first.signal)
    first.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    releaseIndex()

    const tail = await reader.readTail(DEFAULT_WINDOW_RECORDS)
    expect(tail.lines.at(-1)?.record.uuid).toBe('a3')
    expect(indexCalls).toBe(1)
  })

  it('surfaces a failed line index and lets the next open retry', async () => {
    const fixture = fileFixture(conversationFixture())
    let attempts = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.startsWith('/api/cc/lines/')) {
          attempts++
          if (attempts === 1) {
            return new Response(JSON.stringify({ error: 'no such session' }), { status: 404 })
          }
          return new Response(JSON.stringify(fixture.index), { status: 200 })
        }
        return new Response(fixture.bytes.slice(), { status: 206 })
      }),
    )

    const reader = new SessionReader(sessionOf(fixture))
    await expect(reader.lines()).rejects.toThrow('no such session')
    expect((await reader.lines()).lines).toHaveLength(fixture.index.lines.length)
  })
})
