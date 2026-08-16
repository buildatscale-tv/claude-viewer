// Serves two archives in place. Nothing is copied, rewritten, or pre-extracted,
// so a newer export or a session written a minute ago needs only a refresh.
//
// The claude.ai export:
//   GET  /api/manifest        what both sources hold, with absolute paths
//   POST /api/export-dir      point the viewer at a different export folder
//   GET  /api/data/<name>     the bytes of one export file, Range aware
//
// The Claude Code sessions under ~/.claude, served by codeSessions.mjs:
//   POST /api/cc-dir                                point at a different .claude folder
//   GET  /api/cc/catalog                            every project and session
//   GET  /api/cc/lines/<dir>/<id>                   byte offsets of every line
//   GET  /api/cc/session/<dir>/<id>.jsonl           one session, Range aware
//   GET  /api/cc/tool-result/<dir>/<id>/<name>.txt  one overflowed tool result
//   GET  /api/cc/subagents/<dir>/<id>               the transcripts of one session
//   GET  /api/cc/subagent/<dir>/<id>/<name>.jsonl   one subagent transcript, Range aware
//   GET  /api/cc/sublines/<dir>/<id>/<name>         byte offsets of one transcript
//   GET  /api/cc/history                            the prompt history, Range aware
//   GET  /api/cc/search?q=&project=&tools=1&subagents=1   streaming search
//
// Range matters. conversations.json can pass 100 MB and one session here can
// pass 70 MB, so the viewer indexes each once and then reads back by offset.
//
// Either source may be missing and the other still works. Both serve an
// allowlist and nothing else, which is what keeps the server safe to reach over
// a private network. The allowlist matters more on the Claude Code side, where
// the same folder holds credentials.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { MARKER_DIR, holdsSessions, resolveClaudeHome, saveClaudeDir } from './claudeHome.mjs'
import { createCodeRoutes } from './codeSessions.mjs'
import {
  MARKER_FILE,
  holdsExport,
  normalizePath,
  resolveExportRoot,
  saveRoot,
} from './exportRoot.mjs'

/** Files at the top level of an export. */
const TOP_LEVEL_FILES = ['conversations.json', 'memories.json', 'users.json', 'login_history.json']

/** One file per project, named after the project uuid. */
const PROJECT_FILE = /^projects\/[A-Za-z0-9._-]+\.json$/

const MIME = { '.json': 'application/json; charset=utf-8' }

async function statOrNull(target) {
  try {
    return await fsp.stat(target)
  } catch {
    return null
  }
}

function describe(root, name, stat) {
  return { name, path: path.join(root, name), size: stat.size, mtime: stat.mtimeMs }
}

async function buildExportManifest(state) {
  if (!state.root) {
    return { configured: false, root: '', source: state.source, tried: state.tried, marker: MARKER_FILE }
  }

  const files = {}
  for (const name of TOP_LEVEL_FILES) {
    const stat = await statOrNull(path.join(state.root, name))
    files[name.replace('.json', '')] = stat ? describe(state.root, name, stat) : null
  }

  const projects = []
  const projectDir = path.join(state.root, 'projects')
  if (await statOrNull(projectDir)) {
    const entries = await fsp.readdir(projectDir)
    for (const entry of entries.filter((name) => name.endsWith('.json')).sort()) {
      const name = `projects/${entry}`
      if (!PROJECT_FILE.test(name)) continue
      const stat = await statOrNull(path.join(state.root, name))
      if (stat) projects.push(describe(state.root, name, stat))
    }
  }

  return {
    configured: Boolean(files.conversations),
    root: state.root,
    source: state.source,
    tried: state.tried,
    marker: MARKER_FILE,
    files,
    projects,
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      // A path is short. Anything larger is not a path.
      if (body.length > 8192) reject(new Error('body too large'))
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  let start
  let end
  if (rawStart === '') {
    // A suffix range asks for the last N bytes.
    if (rawEnd === '') return null
    start = Math.max(0, size - Number(rawEnd))
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Number(rawEnd)
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null
  return { start, end: Math.min(end, size - 1) }
}

/**
 * One file, Range aware. `asType` names the content type for a caller whose
 * extension the map above does not cover, which is how codeSessions.mjs serves
 * a .jsonl and a tool result through this same implementation.
 */
async function serveFile(req, res, target, asType) {
  const stat = await statOrNull(target)
  if (!stat || !stat.isFile()) {
    sendJson(res, 404, { error: 'not found', path: target })
    return
  }

  const type = asType ?? MIME[path.extname(target)] ?? 'application/octet-stream'
  const range = parseRange(req.headers.range, stat.size)

  if (req.method === 'HEAD') {
    res.writeHead(200, {
      'content-type': type,
      'content-length': stat.size,
      'accept-ranges': 'bytes',
      'last-modified': stat.mtime.toUTCString(),
      'cache-control': 'no-store',
    })
    res.end()
    return
  }

  if (range) {
    res.writeHead(206, {
      'content-type': type,
      'content-length': range.end - range.start + 1,
      'content-range': `bytes ${range.start}-${range.end}/${stat.size}`,
      'accept-ranges': 'bytes',
      'last-modified': stat.mtime.toUTCString(),
      'cache-control': 'no-store',
    })
    fs.createReadStream(target, { start: range.start, end: range.end }).pipe(res)
    return
  }

  res.writeHead(200, {
    'content-type': type,
    'content-length': stat.size,
    'accept-ranges': 'bytes',
    'last-modified': stat.mtime.toUTCString(),
    'cache-control': 'no-store',
  })
  fs.createReadStream(target).pipe(res)
}

/**
 * Connect style middleware, used by the Vite dev server and by server.mjs.
 *
 * `root` overrides every other source of the export path, `claudeRoot` does the
 * same for the session folder. `allowSetRoot` false turns off both setup
 * endpoints, which suits a shared or read only deployment.
 */
export function dataMiddleware({ root, claudeRoot, allowSetRoot = true } = {}) {
  const state = { root: '', source: 'pending', tried: [] }
  const ready = resolveExportRoot({ explicit: root }).then((resolved) => {
    state.root = resolved.valid ? resolved.root : ''
    state.source = resolved.source
    state.tried = resolved.tried
    // A path given by flag or environment that holds no export is a mistake
    // worth naming, rather than a silent fall back to a search.
    if (!resolved.valid && (resolved.source === 'flag' || resolved.source === 'environment')) {
      console.warn(`No ${MARKER_FILE} in ${resolved.root} (from the ${resolved.source})`)
    }
    return state
  })

  const codeState = { root: '', realRoot: '', source: 'pending', tried: [], platform: process.platform }
  const codeReady = resolveClaudeHome({ explicit: claudeRoot }).then((resolved) => {
    codeState.root = resolved.valid ? resolved.root : ''
    codeState.realRoot = resolved.realRoot
    codeState.source = resolved.valid ? resolved.source : 'none'
    codeState.tried = resolved.tried
    codeState.platform = resolved.platform
    if (!resolved.valid && (resolved.source === 'flag' || resolved.source === 'environment')) {
      console.warn(`No ${MARKER_DIR} folder in ${resolved.root} (from the ${resolved.source})`)
    }
    return codeState
  })

  const code = createCodeRoutes({ state: codeState, ready: codeReady, serveFile, sendJson })

  async function buildManifest(exportState) {
    return { ...(await buildExportManifest(exportState)), codeSessions: await code.manifest() }
  }

  return function claudeExportMiddleware(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      // A malformed escape is a bad request, not a reason to throw inside the
      // middleware and take the connection down.
      sendJson(res, 400, { error: 'bad path' })
      return
    }

    if (pathname === '/api/manifest') {
      Promise.all([ready, codeReady])
        .then(() => buildManifest(state))
        .then((manifest) => sendJson(res, 200, manifest))
        .catch((error) => sendJson(res, 500, { error: String(error) }))
      return
    }

    if (pathname === '/api/export-dir') {
      if (!allowSetRoot) {
        sendJson(res, 403, { error: 'the export folder is fixed on this server' })
        return
      }
      ready
        .then(async () => {
          const body = await readBody(req)
          const wanted = normalizePath(JSON.parse(body || '{}').path)
          if (!wanted) {
            sendJson(res, 400, { error: 'give a folder path' })
            return
          }
          if (!(await holdsExport(wanted))) {
            sendJson(res, 400, { error: `no ${MARKER_FILE} in ${wanted}` })
            return
          }
          state.root = wanted
          state.source = 'saved'
          await saveRoot(wanted)
          sendJson(res, 200, await buildManifest(state))
        })
        .catch((error) => sendJson(res, 500, { error: String(error) }))
      return
    }

    if (pathname === '/api/cc-dir') {
      if (!allowSetRoot) {
        sendJson(res, 403, { error: 'the session folder is fixed on this server' })
        return
      }
      codeReady
        .then(async () => {
          const body = await readBody(req)
          const wanted = normalizePath(JSON.parse(body || '{}').path)
          if (!wanted) {
            sendJson(res, 400, { error: 'give a folder path' })
            return
          }
          if (!(await holdsSessions(wanted))) {
            sendJson(res, 400, { error: `no ${MARKER_DIR} folder in ${wanted}` })
            return
          }
          codeState.root = wanted
          // The resolved form is what every path check compares against, so it
          // has to move with the root.
          codeState.realRoot = await fsp.realpath(wanted)
          codeState.source = 'saved'
          await saveClaudeDir(wanted)
          sendJson(res, 200, await code.manifest())
        })
        .catch((error) => sendJson(res, 500, { error: String(error) }))
      return
    }

    if (pathname.startsWith('/api/cc/')) {
      code.handle(req, res, pathname, url).catch((error) => {
        // The search endpoint streams, so a late failure has already sent its
        // headers. Ending the response is all that is left.
        if (res.headersSent) res.end()
        else sendJson(res, 500, { error: String(error) })
      })
      return
    }

    if (pathname.startsWith('/api/data/')) {
      const name = pathname.slice('/api/data/'.length)
      if (!TOP_LEVEL_FILES.includes(name) && !PROJECT_FILE.test(name)) {
        sendJson(res, 403, { error: 'only the files of a Claude export are served' })
        return
      }
      ready
        .then(() => {
          if (!state.root) {
            sendJson(res, 409, { error: 'no export folder is set' })
            return
          }
          return serveFile(req, res, path.join(state.root, name))
        })
        .catch((error) => sendJson(res, 500, { error: String(error) }))
      return
    }

    next()
  }
}
