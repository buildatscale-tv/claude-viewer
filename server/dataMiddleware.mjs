// Serves a Claude account export in place. Nothing is copied, rewritten, or
// pre-extracted, so a newer export in the same folder needs only a refresh.
//
// Endpoints:
//   GET  /api/manifest        what the export holds, with absolute paths
//   POST /api/export-dir      point the viewer at a different folder
//   GET  /api/data/<name>     the bytes of one export file, Range aware
//
// Range matters. conversations.json can pass 100 MB, so the viewer indexes it
// once and then reads single conversations back by byte offset.
//
// Only the files a Claude export contains are served, and only from the chosen
// folder. The list below is the whole surface, which keeps the server safe to
// reach over a private network.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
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

async function buildManifest(state) {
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

async function serveFile(req, res, target) {
  const stat = await statOrNull(target)
  if (!stat || !stat.isFile()) {
    sendJson(res, 404, { error: 'not found', path: target })
    return
  }

  const type = MIME[path.extname(target)] ?? 'application/octet-stream'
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
 * `root` overrides every other source of the path. `allowSetRoot` false turns
 * off the setup endpoint, which suits a shared or read only deployment.
 */
export function dataMiddleware({ root, allowSetRoot = true } = {}) {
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

  return function claudeExportMiddleware(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const pathname = decodeURIComponent(url.pathname)

    if (pathname === '/api/manifest') {
      ready
        .then(buildManifest)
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
