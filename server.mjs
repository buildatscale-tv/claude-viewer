// Static server for the built viewer, plus the endpoints for both archives.
// Node built-ins only, so `npm start` needs nothing beyond the build.
//
//   npm start                                  find the export and the sessions
//   npm start -- --export-dir ~/claude-data    say where the export is
//   npm start -- --claude-dir ~/.claude        say where the sessions are
//   npm start -- --host --port 8080            reach it from another device
//   npm start -- --bind 100.64.0.1             bind one address only
//
// CLAUDE_EXPORT_DIR, CLAUDE_CONFIG_DIR, HOST, and PORT do the same as the flags.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { resolveClaudeHome } from './server/claudeHome.mjs'
import { dataMiddleware } from './server/dataMiddleware.mjs'
import { resolveExportRoot } from './server/exportRoot.mjs'

const { values: flags } = parseArgs({
  options: {
    'export-dir': { type: 'string', short: 'd' },
    // Declared, because an option parseArgs does not know about is read as a
    // boolean and the path after it becomes a stray positional.
    'claude-dir': { type: 'string' },
    port: { type: 'string', short: 'p' },
    // A bare flag, so --host never swallows the token that follows it.
    host: { type: 'boolean', default: false },
    bind: { type: 'string' },
    'no-setup': { type: 'boolean', default: false },
  },
  strict: false,
})

const PORT = Number(flags.port ?? process.env.PORT ?? 4173)
// --host means every interface, which is what a phone or another machine on the
// tailnet needs. --bind takes one address instead.
const HOST = flags.bind ?? process.env.HOST ?? (flags.host ? '0.0.0.0' : '127.0.0.1')
const DIST = path.resolve(import.meta.dirname, 'dist')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
}

const serveData = dataMiddleware({
  root: flags['export-dir'],
  claudeRoot: flags['claude-dir'],
  allowSetRoot: !flags['no-setup'],
})

async function sendAsset(res, target) {
  const body = await fsp.readFile(target)
  res.writeHead(200, {
    'content-type': MIME[path.extname(target)] ?? 'application/octet-stream',
    'content-length': body.length,
    'cache-control': target.includes(`${path.sep}assets${path.sep}`)
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  })
  res.end(body)
}

const server = http.createServer((req, res) => {
  serveData(req, res, async () => {
    if (!fs.existsSync(DIST)) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('The viewer is not built yet. Run: npm run build\n')
      return
    }

    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    const candidate = path.resolve(DIST, `.${pathname}`)
    const inside = candidate === DIST || candidate.startsWith(DIST + path.sep)

    try {
      if (inside && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        await sendAsset(res, candidate)
      } else {
        // Single page app: every other path falls back to the shell.
        await sendAsset(res, path.join(DIST, 'index.html'))
      }
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(String(error))
    }
  })
})

server.listen(PORT, HOST, async () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST
  console.log(`Claude export viewer   http://${shown}:${PORT}`)
  if (HOST === '0.0.0.0') console.log(`Reachable on every interface of this machine, on port ${PORT}`)

  const resolved = await resolveExportRoot({ explicit: flags['export-dir'] })
  if (resolved.valid) {
    console.log(`Reading export from    ${resolved.root} (${resolved.source})`)
  } else {
    console.log('No export folder found. The page will ask for the path.')
    console.log(`Places tried:          ${resolved.tried.join(', ')}`)
  }

  const sessions = await resolveClaudeHome({ explicit: flags['claude-dir'] })
  if (sessions.valid) {
    console.log(`Reading sessions from  ${sessions.root} (${sessions.source})`)
  } else {
    console.log('No Claude Code folder found. The page will ask for the path.')
    console.log(`Places tried:          ${sessions.tried.join(', ')}`)
  }
})
