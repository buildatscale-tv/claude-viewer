// The folder resolver, and the catalog built over a synthetic tree. Nothing
// here reads the real ~/.claude, so the run needs no private data.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { defaultClaudeDir, holdsSessions, resolveClaudeHome } from './claudeHome.mjs'
import { buildCatalog } from './codeSessions.mjs'

const DEMO = '/tmp/claude-code-demo'

let tmp = ''

beforeAll(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cc-home-'))
  await fsp.mkdir(path.join(tmp, 'good', 'projects'), { recursive: true })
  await fsp.mkdir(path.join(tmp, 'empty'), { recursive: true })
  // A file called projects is not a projects folder.
  await fsp.mkdir(path.join(tmp, 'file'), { recursive: true })
  await fsp.writeFile(path.join(tmp, 'file', 'projects'), 'not a folder\n')
})

afterAll(async () => {
  if (tmp) await fsp.rm(tmp, { recursive: true, force: true })
})

describe('holdsSessions', () => {
  it('wants a projects directory, empty or not', async () => {
    expect(await holdsSessions(path.join(tmp, 'good'))).toBe(true)
    expect(await holdsSessions(path.join(tmp, 'empty'))).toBe(false)
    expect(await holdsSessions(path.join(tmp, 'file'))).toBe(false)
    expect(await holdsSessions('')).toBe(false)
  })
})

describe('resolveClaudeHome', () => {
  it('takes the flag first and reports where it came from', async () => {
    const resolved = await resolveClaudeHome({ explicit: path.join(tmp, 'good') })
    expect(resolved).toMatchObject({ source: 'flag', valid: true, platform: process.platform })
    expect(resolved.realRoot).toBe(await fsp.realpath(path.join(tmp, 'good')))
  })

  it('expands a ~ and drops the quotes a paste carries', async () => {
    const resolved = await resolveClaudeHome({ explicit: '"~/.claude"' })
    expect(resolved.root).toBe(path.join(os.homedir(), '.claude'))
  })

  it('reports an invalid flag path rather than searching on', async () => {
    const resolved = await resolveClaudeHome({ explicit: path.join(tmp, 'empty') })
    expect(resolved).toMatchObject({ source: 'flag', valid: false, realRoot: '' })
    expect(resolved.tried).toEqual([path.join(tmp, 'empty')])
  })

  it('falls back to the platform default, which is ~/.claude everywhere', () => {
    expect(defaultClaudeDir()).toBe(path.join(os.homedir(), '.claude'))
  })
})

describe('the catalog over the demo tree', () => {
  it('reads every project, keeps the empty one, and never decodes a folder name', async () => {
    const realRoot = await fsp.realpath(DEMO)
    const state = { root: DEMO, realRoot, source: 'flag', tried: [DEMO], platform: process.platform }
    const { catalog } = await buildCatalog(state, { version: 1, root: '', entries: {} })

    expect(catalog.root).toBe(DEMO)
    expect(catalog.hasHistory).toBe(true)
    expect(catalog.historySize).toBeGreaterThan(0)

    const dirs = catalog.projects.map((project) => project.dir).sort()
    expect(dirs).toEqual([
      '-Users-alex-Development-orbit-api',
      '-Users-alex-Development-orbit-web',
      '-Users-alex-Development-scratch',
    ])

    // B2h. A folder holding only a subfolder is a project with no session.
    const scratch = catalog.projects.find((project) => project.dir === '-Users-alex-Development-scratch')
    expect(scratch).toMatchObject({ sessionCount: 0, cwd: '', cwdExists: false, newest: null })

    // An orphaned subfolder holds tool results whose session file is gone. It
    // is not a session, and 20 of 200 subfolders in the real archive are one.
    const orphans = []
    for (const project of catalog.projects) {
      const entries = await fsp.readdir(path.join(realRoot, 'projects', project.dir), { withFileTypes: true })
      const files = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name))
      for (const entry of entries.filter((entry) => entry.isDirectory())) {
        if (!files.has(`${entry.name}.jsonl`)) orphans.push(entry.name)
      }
    }
    expect(orphans.length).toBeGreaterThan(0)
    const ids = catalog.projects.flatMap((project) => project.sessions.map((session) => session.id))
    for (const orphan of orphans) expect(ids).not.toContain(orphan)
    expect(ids.length).toBe(4)

    const api = catalog.projects.find((project) => project.dir === '-Users-alex-Development-orbit-api')
    expect(api.sessionCount).toBe(2)
    expect(api.bytes).toBeGreaterThan(0)
    // The cwd comes from a record, not from the folder name.
    expect(api.cwd).toBe('/Users/alex/Development/orbit-api')
    expect(api.sessions.some((session) => session.hasToolResults)).toBe(true)
    for (const session of api.sessions) {
      expect(session.title).not.toBe('')
      expect(['ai-title', 'summary', 'prompt']).toContain(session.titleSource)
      expect(session.first).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(session.last).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  })

  it('invents no session for a subfolder that has no .jsonl beside it', async () => {
    // 20 of 200 session subfolders in the real archive are orphans: a
    // tool-results folder whose session file is gone. A folder is never a
    // session, only a .jsonl at the top level of a project folder is.
    const root = path.join(tmp, 'orphan')
    const project = path.join(root, 'projects', '-Users-alex-Development-orbit-api')
    await fsp.mkdir(path.join(project, 'e8e7e35f-908b-4cbf-9506-7c95e1076d78', 'tool-results'), {
      recursive: true,
    })
    await fsp.writeFile(
      path.join(project, 'e8e7e35f-908b-4cbf-9506-7c95e1076d78', 'tool-results', 'toolu_01.txt'),
      'orphaned output\n',
    )
    await fsp.writeFile(
      path.join(project, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'),
      `${JSON.stringify({ type: 'user', cwd: '/Users/alex/x', timestamp: '2026-08-01T10:00:00.000Z', message: { content: 'real' } })}\n`,
    )

    const state = {
      root,
      realRoot: await fsp.realpath(root),
      source: 'flag',
      tried: [root],
      platform: process.platform,
    }
    const { catalog } = await buildCatalog(state, { version: 1, root: '', entries: {} })
    const sessions = catalog.projects.flatMap((project) => project.sessions)
    expect(sessions.map((session) => session.id)).toEqual(['aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'])
  })

  it('counts subagent transcripts by name, and counts nothing else', async () => {
    const root = path.join(tmp, 'subagents')
    const project = path.join(root, 'projects', '-Users-alex-Development-orbit-api')
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const bare = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff'
    await fsp.mkdir(path.join(project, id, 'subagents'), { recursive: true })
    await fsp.writeFile(
      path.join(project, `${id}.jsonl`),
      `${JSON.stringify({ type: 'user', cwd: '/x', timestamp: '2026-08-01T10:00:00.000Z', message: { content: 'go' } })}\n`,
    )
    for (const name of ['agent-a76148f.jsonl', 'agent-aprompt_suggestion-834c0f.jsonl', 'notes.jsonl']) {
      await fsp.writeFile(path.join(project, id, 'subagents', name), '{"type":"user"}\n')
    }
    // A transcript shaped symlink pointing out of the tree is not a transcript.
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'cc-away-'))
    await fsp.writeFile(path.join(outside, 'secret.jsonl'), '{"secret":true}\n')
    await fsp.symlink(path.join(outside, 'secret.jsonl'), path.join(project, id, 'subagents', 'agent-aescape.jsonl'))
    await fsp.writeFile(path.join(project, `${bare}.jsonl`), '{"type":"user"}\n')

    const state = {
      root,
      realRoot: await fsp.realpath(root),
      source: 'flag',
      tried: [root],
      platform: process.platform,
    }
    const { catalog } = await buildCatalog(state, { version: 1, root: '', entries: {} })
    const sessions = Object.fromEntries(
      catalog.projects.flatMap((entry) => entry.sessions).map((session) => [session.id, session]),
    )
    // notes.jsonl sits in the folder and is not a transcript.
    expect(sessions[id].subagentCount).toBe(2)
    // A session with no subagents folder reports zero, not nothing.
    expect(sessions[bare].subagentCount).toBe(0)
    expect(Object.keys(sessions).sort()).toEqual([id, bare].sort())
  })

  it('rebuilds nothing when the cache key still matches', async () => {
    const realRoot = await fsp.realpath(DEMO)
    const state = { root: DEMO, realRoot, source: 'flag', tried: [DEMO], platform: process.platform }
    const cold = await buildCatalog(state, { version: 1, root: '', entries: {} })
    expect(cold.rebuilt).toBeGreaterThan(0)

    const warm = await buildCatalog(state, cold.cache)
    expect(warm.rebuilt).toBe(0)
    expect(warm.catalog).toEqual(cold.catalog)
  })
})
