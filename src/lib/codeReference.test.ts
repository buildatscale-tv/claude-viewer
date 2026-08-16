// Nothing here reads ~/.claude. The records are built by hand, and the jq
// check writes its own file to a temp folder.
//
// The app tsconfig covers src/ with DOM types only, so the node types this one
// test needs are pulled in here rather than widened for the whole tree.
/// <reference types="node" />

import { execFileSync, execSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  codeJqCommand,
  codeReferenceLine,
  hitReference,
  isCodeReference,
  jqCommandOf,
  messageReference,
  referenceLineOf,
  sessionFilePath,
  sessionReference,
  toolCallReference,
  turnReference,
} from './codeReference'
import { jqOf, pointerOf } from './reference'
import type { CodeToolCall, CodeTurn } from './codeData'
import type { CodeSearchHit, CodeSession } from './codeTypes'

const FILE = '/Users/alex/.claude/projects/-Users-alex-Development-orbit-api/7d65a94d.jsonl'
const UUID = 'c182849f-d99a-540b-8b67-003f781dc955'

// Every fixture is built through a typed factory rather than asserted into
// place. A record here has to track its model, and an assertion on an object
// literal would swallow the next field one of them gains.

const session = (fields: Partial<CodeSession> = {}): Pick<CodeSession, 'id' | 'title'> => ({
  id: '7d65a94d',
  title: 'Fix the connection pool',
  ...fields,
})

const turn = (fields: Partial<CodeTurn> = {}): CodeTurn => ({
  uuid: UUID,
  parentUuid: null,
  role: 'assistant',
  line: 4,
  timestamp: '2026-07-14T09:12:25Z',
  model: 'claude-opus-4-7',
  blocks: [],
  toolCalls: [],
  usage: null,
  durationMs: null,
  errors: [],
  attachments: [],
  isMeta: false,
  isSidechain: false,
  gitBranch: 'main',
  version: '2.1.220',
  cwd: '/Users/alex/Development/orbit-api',
  record: { type: 'assistant', uuid: UUID },
  ...fields,
})

const call = (fields: Partial<CodeToolCall> = {}): CodeToolCall => ({
  id: 'toolu_1d20c3a03cc8559db8a741',
  name: 'Bash',
  input: { command: 'ls' },
  line: 4,
  result: null,
  subagentId: '',
  ...fields,
})

const hit = (fields: Partial<CodeSearchHit> = {}): CodeSearchHit => ({
  kind: 'hit',
  dir: '-Users-alex-Development-orbit-api',
  id: '7d65a94d',
  title: 'Fix the connection pool',
  line: 4,
  uuid: UUID,
  role: 'assistant',
  field: 'text',
  when: '2026-07-14T09:12:25Z',
  snippet: 'the pool',
  ...fields,
})

describe('the reference line', () => {
  it('names the line, one based, with the uuid in the label', () => {
    // line 4 is the fifth line of the file. An editor and jq both count from 1.
    expect(codeReferenceLine(turnReference(FILE, turn()))).toBe(
      `@file:${FILE} @ line 5 (assistant message; uuid ${UUID})`,
    )
  })

  it('names a user record by its role', () => {
    const reference = messageReference(FILE, { line: 2, uuid: UUID, role: 'user' })
    expect(codeReferenceLine(reference)).toBe(
      `@file:${FILE} @ line 3 (user message; uuid ${UUID})`,
    )
  })

  it('carries the tool name and the block id for a tool call', () => {
    expect(codeReferenceLine(toolCallReference(FILE, turn(), call()))).toBe(
      `@file:${FILE} @ line 5 (Bash tool call; uuid ${UUID}; tool_use_id toolu_1d20c3a03cc8559db8a741)`,
    )
  })

  it('leaves the line out of a whole session reference', () => {
    expect(codeReferenceLine(sessionReference(FILE, session(), 23))).toBe(
      `@file:${FILE} (session "Fix the connection pool"; 23 records)`,
    )
  })

  it('drops the record count when it is not known yet', () => {
    expect(codeReferenceLine(sessionReference(FILE, session()))).toBe(
      `@file:${FILE} (session "Fix the connection pool")`,
    )
  })

  it('names an untitled session rather than leaving the label empty', () => {
    const reference = sessionReference(FILE, session({ title: '' }))
    expect(codeReferenceLine(reference)).toBe(`@file:${FILE} (session "Untitled")`)
  })

  it('omits the uuid where the record carries none', () => {
    const reference = messageReference(FILE, { line: 0, uuid: '', role: 'user' })
    expect(codeReferenceLine(reference)).toBe(`@file:${FILE} @ line 1 (user message)`)
  })

  it('reads a search hit, which names the same three fields', () => {
    expect(codeReferenceLine(hitReference(FILE, hit()))).toBe(
      `@file:${FILE} @ line 5 (assistant message; uuid ${UUID})`,
    )
  })
})

describe('the jq command', () => {
  it('selects the record by uuid', () => {
    expect(codeJqCommand(turnReference(FILE, turn()))).toBe(
      `jq -c 'select(.uuid=="${UUID}")' '${FILE}'`,
    )
  })

  it('narrows to the block for a tool call', () => {
    expect(codeJqCommand(toolCallReference(FILE, turn(), call()))).toBe(
      `jq -c 'select(.uuid=="${UUID}") | .message.content[]? | select(.id=="toolu_1d20c3a03cc8559db8a741")' '${FILE}'`,
    )
  })

  it('falls back to the line where the record carries no uuid', () => {
    const reference = messageReference(FILE, { line: 0, uuid: '', role: 'user' })
    expect(codeJqCommand(reference)).toBe(`jq -c 'select(input_line_number==1)' '${FILE}'`)
  })

  it('prints the whole file for a session reference', () => {
    expect(codeJqCommand(sessionReference(FILE, session()))).toBe(`jq -c . '${FILE}'`)
  })

  it('closes and reopens the quoting around a path holding a quote', () => {
    const quoted = `/Users/o'brien/.claude/projects/x/y.jsonl`
    const command = codeJqCommand(sessionReference(quoted, session()))
    expect(command).toBe(String.raw`jq -c . '/Users/o'\''brien/.claude/projects/x/y.jsonl'`)
  })

  it('drops anything that could break out of the jq string', () => {
    const reference = messageReference(FILE, { line: 1, uuid: `a" or true or "b`, role: 'user' })
    expect(codeJqCommand(reference)).toBe(`jq -c 'select(.uuid=="aortrueorb")' '${FILE}'`)
  })
})

// The point of the command is that a person can paste it into a terminal, so
// the string is run rather than only compared. Skipped where jq is missing,
// because the viewer does not depend on it.
const hasJq = (() => {
  try {
    execFileSync('jq', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe.skipIf(!hasJq)('the jq command against a real file', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'code-reference-'))
  const file = path.join(folder, 'session.jsonl')
  const records = [
    { type: 'permission-mode', permissionMode: 'default' },
    { type: 'user', uuid: 'u-1', message: { role: 'user', content: 'a plain string prompt' } },
    {
      type: 'assistant',
      uuid: UUID,
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Looking now.' },
          { type: 'tool_use', id: call().id, name: 'Bash', input: { command: 'ls' } },
        ],
      },
    },
  ]
  // No trailing newline, which one file in a twenty file sample also lacks.
  writeFileSync(file, records.map((record) => JSON.stringify(record)).join('\n'))

  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  const run = (command: string) => execSync(command, { encoding: 'utf8' }).trim()

  it('prints the one record the uuid names', () => {
    const output = run(codeJqCommand(messageReference(file, { line: 2, uuid: UUID, role: 'assistant' })))
    expect(output.split('\n')).toHaveLength(1)
    expect(JSON.parse(output).uuid).toBe(UUID)
  })

  it('prints the one block the tool call names', () => {
    const output = run(codeJqCommand(toolCallReference(file, turn(), call({ line: 2 }))))
    expect(JSON.parse(output)).toMatchObject({ type: 'tool_use', name: 'Bash' })
  })

  it('reaches a record with no uuid by its line', () => {
    const reference = messageReference(file, { line: 0, uuid: '', role: 'user' })
    expect(JSON.parse(run(codeJqCommand(reference))).type).toBe('permission-mode')
  })

  it('does not stop on a record whose content is a plain string', () => {
    // `.[]` over a string ends the run for the whole file, so the filter uses
    // `[]?`. The tool call two lines further down still has to print.
    const output = run(codeJqCommand(toolCallReference(file, turn(), call({ line: 2 }))))
    expect(output).toContain('tool_use')
  })

  it('prints every record for a session reference', () => {
    const output = run(codeJqCommand(sessionReference(file, session())))
    expect(output.split('\n')).toHaveLength(records.length)
  })
})

describe('the two archives share one button', () => {
  it('keeps the JSON Pointer format for a claude.ai reference', () => {
    const reference = {
      path: '/Users/alex/claude-data/conversations.json',
      pointer: pointerOf(487, 'chat_messages', 12),
      jq: jqOf(487, 'chat_messages', 12),
      label: 'human message 13',
    }
    expect(isCodeReference(reference)).toBe(false)
    expect(referenceLineOf(reference)).toBe(
      '@file:/Users/alex/claude-data/conversations.json @ /487/chat_messages/12 (JSON Pointer; human message 13)',
    )
    expect(jqCommandOf(reference)).toBe(
      `jq '.[487]["chat_messages"][12]' '/Users/alex/claude-data/conversations.json'`,
    )
  })

  it('picks the line format for a Claude Code reference', () => {
    const reference = turnReference(FILE, turn())
    expect(isCodeReference(reference)).toBe(true)
    expect(referenceLineOf(reference)).toBe(codeReferenceLine(reference))
    expect(jqCommandOf(reference)).toBe(codeJqCommand(reference))
  })
})

describe('the path of a session', () => {
  it('joins the root, the folder, and the id', () => {
    expect(sessionFilePath('/Users/alex/.claude', '-Users-alex-orbit', 'abc')).toBe(
      '/Users/alex/.claude/projects/-Users-alex-orbit/abc.jsonl',
    )
  })

  it('tolerates a trailing separator on the root', () => {
    expect(sessionFilePath('/Users/alex/.claude/', '-x', 'abc')).toBe(
      '/Users/alex/.claude/projects/-x/abc.jsonl',
    )
  })

  it('gives a relative path when the root is not known', () => {
    expect(sessionFilePath('', '-x', 'abc')).toBe('projects/-x/abc.jsonl')
  })
})
