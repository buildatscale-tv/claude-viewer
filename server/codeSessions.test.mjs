// The path allowlist is the whole safety story, so it is tested first and
// hardest. ~/.claude holds credentials, mcpServers blocks with API keys, shell
// snapshots, and caches. Only four shapes are served.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  DENIED,
  buildLineIndex,
  classifyCodePath,
  parseQuery,
  rawFormsOf,
  rawHasAll,
  resolveCodePath,
  searchFile,
  summariseEdges,
} from './codeSessions.mjs'

const DEMO = '/tmp/claude-code-demo'

let tmp = ''
let realTmp = ''

beforeAll(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cc-guard-'))
  // Realpath, because /tmp is a symlink to /private/tmp on macOS and the guard
  // compares resolved paths.
  realTmp = await fsp.realpath(tmp)

  const dir = path.join(tmp, 'projects', 'proj-one')
  await fsp.mkdir(path.join(dir, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'tool-results'), {
    recursive: true,
  })
  await fsp.mkdir(path.join(dir, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'subagents'), {
    recursive: true,
  })
  await fsp.writeFile(path.join(dir, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'), '{}\n')
  await fsp.writeFile(
    path.join(dir, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'tool-results', 'toolu_01.txt'),
    'output\n',
  )
  await fsp.writeFile(
    path.join(dir, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'subagents', 'agent-a76148f.jsonl'),
    '{"type":"user","isSidechain":true,"agentId":"a76148f","message":{"content":"go"}}\n',
  )
  await fsp.writeFile(path.join(tmp, 'settings.json'), '{}\n')
  await fsp.writeFile(path.join(tmp, '.claude.json'), '{"mcpServers":{"x":{"env":{"KEY":"secret"}}}}\n')

  // A secret outside the tree, and a session shaped symlink pointing at it.
  const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'cc-outside-'))
  await fsp.writeFile(path.join(outside, 'secrets.jsonl'), '{"token":"secret"}\n')
  await fsp.writeFile(path.join(outside, 'agent-asecret.jsonl'), '{"token":"secret"}\n')
  await fsp.symlink(
    path.join(outside, 'secrets.jsonl'),
    path.join(dir, '11111111-2222-3333-4444-555555555555.jsonl'),
  )
  // The same trick at a transcript name, and at the subagents folder itself.
  await fsp.symlink(
    path.join(outside, 'secrets.jsonl'),
    path.join(dir, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'subagents', 'agent-aescape.jsonl'),
  )
  await fsp.mkdir(path.join(dir, '22222222-3333-4444-5555-666666666666'), { recursive: true })
  await fsp.symlink(outside, path.join(dir, '22222222-3333-4444-5555-666666666666', 'subagents'))
  // A symlink to the whole outside folder, at a project folder name.
  await fsp.symlink(outside, path.join(tmp, 'projects', 'escape'))
})

afterAll(async () => {
  if (tmp) await fsp.rm(tmp, { recursive: true, force: true })
})

describe('classifyCodePath', () => {
  it('accepts the three shapes that are served', () => {
    expect(classifyCodePath('projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl')).toMatchObject({
      kind: 'session',
      dir: 'proj-one',
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    })
    expect(
      classifyCodePath('projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/tool-results/toolu_01.txt'),
    ).toMatchObject({ kind: 'tool-result', name: 'toolu_01.txt' })
    expect(classifyCodePath('history.jsonl')).toMatchObject({ kind: 'history' })
  })

  it('takes a tool result name in every shape the archive holds', () => {
    const base = 'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/tool-results'
    for (const name of [
      'toolu_0116eAy12RkRYF8LatVmvi8o.txt',
      'bkl83hgd2.txt',
      'mcp-trello-get_cards_by_list_id-1785870189932.txt',
    ]) {
      expect(classifyCodePath(`${base}/${name}`)).toMatchObject({ kind: 'tool-result', name })
    }
    // The name is still a name and not a path.
    expect(classifyCodePath(`${base}/../../../settings.json`)).toBeNull()
    expect(classifyCodePath(`${base}/notes.md`)).toBeNull()
    expect(classifyCodePath(`${base}/${'x'.repeat(200)}.txt`)).not.toBeNull()
    expect(classifyCodePath(`${base}/${'x'.repeat(201)}.txt`)).toBeNull()
  })

  it('accepts the real folder names, which start with a dash', () => {
    const name = '-Users-alex-Development-acme-platform--claude-worktrees-swift-lovelace'
    expect(classifyCodePath(`projects/${name}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl`)).toMatchObject({
      dir: name,
    })
    // One real folder is named just "-", with a cwd of "/".
    expect(classifyCodePath('projects/-/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl')).toMatchObject({ dir: '-' })
  })

  it('refuses traversal, in every spelling', () => {
    expect(classifyCodePath('../.claude.json')).toBeNull()
    expect(classifyCodePath('../../.claude.json')).toBeNull()
    expect(classifyCodePath('projects/../.claude.json')).toBeNull()
    expect(classifyCodePath('projects/../../etc/passwd')).toBeNull()
    expect(classifyCodePath('projects/./x.jsonl')).toBeNull()
    // A %2e%2e request is decoded before it reaches here, so this is the form
    // the guard actually sees.
    expect(classifyCodePath(decodeURIComponent('%2e%2e/%2e%2e/.claude.json'))).toBeNull()
    expect(classifyCodePath(decodeURIComponent('projects/%2e%2e/settings.json'))).toBeNull()
  })

  it('refuses an absolute path', () => {
    expect(classifyCodePath('/etc/passwd')).toBeNull()
    expect(classifyCodePath('/Users/alex/.claude/settings.json')).toBeNull()
    expect(classifyCodePath('C:\\Users\\alex\\.claude.json')).toBeNull()
  })

  it('refuses every private name the folder holds', () => {
    for (const name of DENIED) {
      expect(classifyCodePath(name)).toBeNull()
      expect(classifyCodePath(`${name}x`)).toBeNull()
      expect(classifyCodePath(`projects/${name}`)).toBeNull()
    }
    expect(classifyCodePath('settings.json')).toBeNull()
    expect(classifyCodePath('.credentials.json')).toBeNull()
    expect(classifyCodePath('debug/log.txt')).toBeNull()
    expect(classifyCodePath('shell-snapshots/snapshot.sh')).toBeNull()
  })

  it('takes a subagent transcript in every name style the archive holds', () => {
    const base = 'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/subagents'
    for (const stem of [
      'agent-a76148f',
      'agent-a5b342f9407949884',
      'agent-aprompt_suggestion-834c0f',
      'agent-acompact-f1df0c',
    ]) {
      expect(classifyCodePath(`${base}/${stem}.jsonl`)).toMatchObject({
        kind: 'subagent',
        dir: 'proj-one',
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        name: `${stem}.jsonl`,
      })
    }
  })

  it('refuses everything else under subagents', () => {
    const base = 'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/subagents'
    // The agent- prefix is part of the shape, so a file that is not a
    // transcript is not served just because it sits in the folder.
    expect(classifyCodePath(`${base}/notes.jsonl`)).toBeNull()
    expect(classifyCodePath(`${base}/agent-a1.txt`)).toBeNull()
    expect(classifyCodePath(`${base}/agent-.jsonl`)).toBeNull()
    expect(classifyCodePath(`${base}/agent-${'a'.repeat(65)}.jsonl`)).toBeNull()
    expect(classifyCodePath(`${base}/../../../../.claude.json`)).toBeNull()
    expect(classifyCodePath(decodeURIComponent(`${base}/%2e%2e/%2e%2e/settings.json`))).toBeNull()
    expect(classifyCodePath(`${base}/agent-a1.jsonl/../../../settings.json`)).toBeNull()
    // The folder name and the session id are fixed parts of the shape.
    expect(classifyCodePath('projects/proj-one/../subagents/agent-a1.jsonl')).toBeNull()
    expect(classifyCodePath('projects/proj-one/settings/subagents/agent-a1.jsonl')).toBeNull()
    expect(
      classifyCodePath('projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/sub/agent-a1.jsonl'),
    ).toBeNull()
  })

  it('refuses a null byte, a backslash, and a wrong extension', () => {
    expect(classifyCodePath('projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl\0.txt')).toBeNull()
    expect(classifyCodePath('projects\\proj-one\\x.jsonl')).toBeNull()
    expect(classifyCodePath('projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.json')).toBeNull()
    expect(classifyCodePath('projects/proj-one/settings.jsonl')).toBeNull()
    expect(classifyCodePath('projects/proj-one/id/subagents/agent-a1.jsonl')).toBeNull()
  })
})

describe('resolveCodePath', () => {
  it('resolves a well formed session inside the root', async () => {
    const found = await resolveCodePath(
      realTmp,
      'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl',
    )
    expect(found).toBe(path.join(realTmp, 'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'))
  })

  it('resolves an overflowed tool result', async () => {
    const found = await resolveCodePath(
      realTmp,
      'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/tool-results/toolu_01.txt',
    )
    expect(found).not.toBeNull()
  })

  it('refuses a symlink that points out of the tree', async () => {
    // The name is a perfectly good session name, so only the realpath catches it.
    expect(classifyCodePath('projects/proj-one/11111111-2222-3333-4444-555555555555.jsonl')).not.toBeNull()
    expect(
      await resolveCodePath(realTmp, 'projects/proj-one/11111111-2222-3333-4444-555555555555.jsonl'),
    ).toBeNull()
  })

  it('refuses a project folder that is a symlink out of the tree', async () => {
    await fsp.writeFile(
      path.join(await fsp.realpath(path.join(tmp, 'projects', 'escape')), 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'),
      '{}\n',
    )
    expect(
      await resolveCodePath(realTmp, 'projects/escape/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'),
    ).toBeNull()
  })

  it('resolves a real transcript, and refuses one that is a symlink out', async () => {
    const base = 'projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/subagents'
    expect(await resolveCodePath(realTmp, `${base}/agent-a76148f.jsonl`)).toBe(
      path.join(realTmp, base, 'agent-a76148f.jsonl'),
    )
    // A perfectly well formed transcript name, so only the realpath catches it.
    expect(classifyCodePath(`${base}/agent-aescape.jsonl`)).not.toBeNull()
    expect(await resolveCodePath(realTmp, `${base}/agent-aescape.jsonl`)).toBeNull()
  })

  it('refuses a transcript reached through a symlinked subagents folder', async () => {
    const relative =
      'projects/proj-one/22222222-3333-4444-5555-666666666666/subagents/agent-asecret.jsonl'
    expect(classifyCodePath(relative)).not.toBeNull()
    expect(await resolveCodePath(realTmp, relative)).toBeNull()
  })

  it('refuses the settings and credentials files on disk', async () => {
    expect(await resolveCodePath(realTmp, 'settings.json')).toBeNull()
    expect(await resolveCodePath(realTmp, '.claude.json')).toBeNull()
    expect(await resolveCodePath(realTmp, '../.claude.json')).toBeNull()
  })

  it('refuses everything when no root is set', async () => {
    expect(await resolveCodePath('', 'history.jsonl')).toBeNull()
  })

  it('refuses a sibling folder whose name starts with the root name', async () => {
    // The separator in the prefix test is what makes /tmp/claude-x fail against
    // a root of /tmp/claude.
    const sibling = `${realTmp}-sibling`
    await fsp.mkdir(path.join(sibling, 'projects', 'proj-one'), { recursive: true })
    await fsp.writeFile(
      path.join(sibling, 'projects', 'proj-one', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'),
      '{}\n',
    )
    try {
      expect(
        await resolveCodePath(realTmp, '../projects/proj-one/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'),
      ).toBeNull()
      expect(path.join(realTmp, 'projects').startsWith(sibling)).toBe(false)
    } finally {
      await fsp.rm(sibling, { recursive: true, force: true })
    }
  })

  it('refuses the real settings.json in the demo tree', async () => {
    const root = await fsp.realpath(DEMO)
    expect(await resolveCodePath(root, 'settings.json')).toBeNull()
    expect(await resolveCodePath(root, 'shell-snapshots/snapshot.sh')).toBeNull()
    expect(await resolveCodePath(root, 'history.jsonl')).not.toBeNull()
  })

  it('serves every sidecar in the demo tree, whatever it is named', async () => {
    const root = await fsp.realpath(DEMO)
    const found = []
    for (const dir of await fsp.readdir(path.join(root, 'projects'))) {
      for (const entry of await fsp.readdir(path.join(root, 'projects', dir), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const results = path.join(root, 'projects', dir, entry.name, 'tool-results')
        for (const name of await fsp.readdir(results).catch(() => [])) {
          found.push(`projects/${dir}/${entry.name}/tool-results/${name}`)
        }
      }
    }
    // One of them is named for an MCP tool and one sits in an orphaned folder
    // whose session file is gone. Both are ordinary bytes and both are served.
    expect(found.some((name) => name.includes('mcp-trello'))).toBe(true)
    expect(found.some((name) => name.includes('orphaned'))).toBe(true)
    for (const relative of found) {
      expect(await resolveCodePath(root, relative)).not.toBeNull()
    }
  })
})

describe('the line scanner', () => {
  async function scan(body, chunkSize) {
    const file = path.join(tmp, `lines-${Math.random().toString(16).slice(2)}.jsonl`)
    await fsp.writeFile(file, body)
    return buildLineIndex(file, { chunkSize })
  }

  it('drops the empty line a trailing newline leaves behind', async () => {
    const index = await scan('{"a":1}\n{"a":2}\n')
    expect(index.lines).toEqual([
      [0, 7],
      [8, 7],
    ])
    expect(index.size).toBe(16)
  })

  it('keeps a final line that has no newline', async () => {
    const index = await scan('{"a":1}\n{"a":2}')
    expect(index.lines).toEqual([
      [0, 7],
      [8, 7],
    ])
  })

  it('handles an empty file and a one line file', async () => {
    expect((await scan('')).lines).toEqual([])
    expect((await scan('{"a":1}')).lines).toEqual([[0, 7]])
    expect((await scan('{"a":1}\n')).lines).toEqual([[0, 7]])
  })

  it('keeps a multi byte character whole across a chunk boundary', async () => {
    // The em dash below is three bytes. A chunk of 4 cuts it in half, which is
    // why the scanner works on bytes and never on decoded text.
    const body = '{"t":"a\u2014b"}\n{"t":"\u2019"}\n'
    const index = await scan(body, 4)
    const bytes = Buffer.from(body)
    expect(index.lines.map(([start, length]) => bytes.toString('utf8', start, start + length))).toEqual([
      '{"t":"a\u2014b"}',
      '{"t":"\u2019"}',
    ])
  })

  it('keeps a truncated final line, which a live session always has', async () => {
    const index = await scan('{"a":1}\n{"a":2', 4)
    expect(index.lines.length).toBe(2)
    expect(index.lines[1]).toEqual([8, 6])
  })
})

describe('the title', () => {
  const line = (record) => `${JSON.stringify(record)}\n`

  it('prefers an ai-title record', () => {
    const head =
      line({ type: 'permission-mode', permissionMode: 'default' }) +
      line({ type: 'summary', summary: 'A summary' }) +
      line({ type: 'ai-title', aiTitle: 'The real title' }) +
      line({ type: 'user', message: { content: 'a prompt' } })
    expect(summariseEdges(head, '', false)).toMatchObject({
      title: 'The real title',
      titleSource: 'ai-title',
    })
  })

  it('falls back to a summary record', () => {
    const head = line({ type: 'summary', summary: 'A summary' }) + line({ type: 'user', message: { content: 'p' } })
    expect(summariseEdges(head, '', false)).toMatchObject({ title: 'A summary', titleSource: 'summary' })
  })

  it('falls back to the first prompt, which 56 percent of sessions need', () => {
    const head =
      line({ type: 'file-history-snapshot' }) +
      line({ type: 'user', isMeta: true, message: { content: 'a meta note' } }) +
      line({ type: 'user', message: { content: [{ type: 'text', text: 'fix\n the   build' }] } })
    expect(summariseEdges(head, '', false)).toMatchObject({ title: 'fix the build', titleSource: 'prompt' })
  })

  it('never takes a tool result for a prompt, and trims to 120 characters', () => {
    const head =
      line({ type: 'user', message: { content: [{ type: 'tool_result', text: 'x'.repeat(300) }] } }) +
      line({ type: 'user', message: { content: 'y'.repeat(300) } })
    const out = summariseEdges(head, '', false)
    expect(out.titleSource).toBe('prompt')
    expect(out.title.length).toBe(120)
    expect(out.title.endsWith('…')).toBe(true)
  })

  it('steps over a machine written wrapper to reach a real sentence', () => {
    const head =
      line({ type: 'user', message: { content: '<command-name>/commit</command-name>' } }) +
      line({ type: 'user', message: { content: 'rewrite the drawer' } })
    expect(summariseEdges(head, '', false)).toMatchObject({
      title: 'rewrite the drawer',
      titleSource: 'prompt',
    })
  })

  it('keeps the wrapper when the window holds nothing else', () => {
    const head = line({ type: 'user', message: { content: '<command-name>/commit</command-name>' } })
    expect(summariseEdges(head, '', false)).toMatchObject({
      title: '<command-name>/commit</command-name>',
      titleSource: 'prompt',
    })
  })

  it('reports none when nothing carries a title', () => {
    expect(summariseEdges(line({ type: 'progress' }), '', false)).toMatchObject({
      title: '',
      titleSource: 'none',
    })
  })

  it('finds a title in the tail when the head has none', () => {
    const head = line({ type: 'progress' })
    const tail = 'cut mid line\n' + line({ type: 'ai-title', aiTitle: 'Written at the end' })
    expect(summariseEdges(head, tail, false)).toMatchObject({ titleSource: 'ai-title' })
  })
})

describe('the working directory', () => {
  const line = (record) => `${JSON.stringify(record)}\n`

  it('reads cwd from a record and never from the folder name', () => {
    // The folder name is lossy. /Users/alex/.toolbox is stored as
    // -Users-alex--toolbox, so a decode cannot tell a dot from a slash.
    const head = line({ type: 'assistant', cwd: '/Users/alex/.toolbox', gitBranch: 'main', version: '2.1.0' })
    const out = summariseEdges(head, '', false)
    expect(out.cwd).toBe('/Users/alex/.toolbox')
    expect(out.gitBranch).toBe('main')
    expect(out.version).toBe('2.1.0')
  })

  it('leaves cwd empty when no record carries one', () => {
    expect(summariseEdges(line({ type: 'permission-mode' }), '', false).cwd).toBe('')
  })

  it('takes the first timestamp from the head and the last from the tail', () => {
    const head = line({ type: 'mode' }) + line({ type: 'user', timestamp: '2026-08-01T10:00:00.000Z' })
    const tail = 'cut\n' + line({ type: 'assistant', timestamp: '2026-08-01T11:00:00.000Z' }) + line({ type: 'summary' })
    const out = summariseEdges(head, tail, true)
    expect(out.first).toBe('2026-08-01T10:00:00.000Z')
    expect(out.last).toBe('2026-08-01T11:00:00.000Z')
  })
})

describe('the search escape forms', () => {
  it('finds a term the file holds as a \\uXXXX escape', () => {
    const terms = parseQuery('don\u2019t')
    // JSON.stringify writes the curly apostrophe as itself, but the file may
    // hold either spelling. Both have to match.
    expect(rawHasAll('{"text":"don\u2019t stop"}'.toLowerCase(), terms)).toBe(true)
    expect(rawHasAll('{"text":"don\\u2019t stop"}'.toLowerCase(), terms)).toBe(true)
    expect(rawHasAll('{"text":"do not stop"}', terms)).toBe(false)
  })

  it('finds an en dash in either spelling', () => {
    const terms = parseQuery('one\u2013two')
    expect(rawHasAll('{"text":"one\u2013two"}'.toLowerCase(), terms)).toBe(true)
    expect(rawHasAll('{"text":"one\\u2013two"}'.toLowerCase(), terms)).toBe(true)
  })

  it('finds a double quote, which the file holds escaped', () => {
    const terms = parseQuery('"the \\"ease\\" function"')
    expect(rawHasAll('{"text":"the \\"ease\\" function"}'.toLowerCase(), terms)).toBe(true)
  })

  it('finds a backslash, which the file holds doubled', () => {
    const terms = parseQuery('C:\\Users')
    expect(rawHasAll('{"text":"c:\\\\users"}'.toLowerCase(), terms)).toBe(true)
  })

  it('offers the plain form, the escaped form, and both cases', () => {
    expect(rawFormsOf('\u00c9t\u00e9')).toContain('\\u00c9t\\u00e9')
    expect(rawFormsOf('\u00c9t\u00e9')).toContain('\\u00e9t\\u00e9')
  })

  it('treats a quoted query as one phrase and bare words as an unordered set', () => {
    expect(parseQuery('one two').length).toBe(2)
    expect(parseQuery('"one two"').length).toBe(1)
    expect(parseQuery('   ').length).toBe(0)
  })
})

describe('searchFile', () => {
  it('reports the line, the role, and a snippet, and never a tool block by default', async () => {
    const file = path.join(tmp, 'search.jsonl')
    await fsp.writeFile(
      file,
      [
        JSON.stringify({ type: 'permission-mode' }),
        JSON.stringify({
          type: 'user',
          uuid: 'u-1',
          timestamp: '2026-08-01T10:00:00.000Z',
          message: { content: 'please fix the widget\u2019s alignment' },
        }),
        JSON.stringify({
          type: 'assistant',
          uuid: 'a-1',
          message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'widget --check' } }] },
        }),
        '',
      ].join('\n'),
    )

    const hits = []
    await searchFile(file, parseQuery('widget\u2019s'), { onHit: (hit) => hits.push(hit) })
    expect(hits.length).toBe(1)
    expect(hits[0]).toMatchObject({ line: 1, uuid: 'u-1', role: 'user', field: 'text' })
    expect(hits[0].snippet).toContain('widget\u2019s alignment')

    const plain = []
    await searchFile(file, parseQuery('widget'), { onHit: (hit) => plain.push(hit) })
    expect(plain.map((hit) => hit.line)).toEqual([1])

    const withTools = []
    await searchFile(file, parseQuery('widget'), { wantTools: true, onHit: (hit) => withTools.push(hit) })
    expect(withTools.map((hit) => hit.field)).toEqual(['text', 'tool'])
  })

  it('finds a line that straddles a chunk boundary', async () => {
    const file = path.join(tmp, 'straddle.jsonl')
    const padding = 'x'.repeat(1 << 19)
    await fsp.writeFile(
      file,
      `${JSON.stringify({ type: 'assistant', uuid: 'a-2', message: { content: [{ type: 'text', text: `${padding} needle` }] } })}\n`,
    )
    const hits = []
    await searchFile(file, parseQuery('needle'), { onHit: (hit) => hits.push(hit) })
    expect(hits.length).toBe(1)
  })

  it('stops at the per session cap', async () => {
    const file = path.join(tmp, 'many.jsonl')
    const one = JSON.stringify({ type: 'user', uuid: 'u', message: { content: 'needle' } })
    await fsp.writeFile(file, `${`${one}\n`.repeat(20)}`)
    const hits = []
    await searchFile(file, parseQuery('needle'), { limit: 5, onHit: (hit) => hits.push(hit) })
    expect(hits.length).toBe(5)
  })

  it('skips a truncated final line without an error', async () => {
    const file = path.join(tmp, 'partial.jsonl')
    await fsp.writeFile(file, `${JSON.stringify({ type: 'user', uuid: 'u', message: { content: 'needle' } })}\n{"type":"user","mess`)
    const hits = []
    await expect(searchFile(file, parseQuery('needle'), { onHit: (hit) => hits.push(hit) })).resolves.toBeTruthy()
    expect(hits.length).toBe(1)
  })
})
