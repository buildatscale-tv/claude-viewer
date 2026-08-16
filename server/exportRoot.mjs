// Works out which folder holds the export.
//
// Order of precedence:
//   1. an --export-dir flag on the command line
//   2. the CLAUDE_EXPORT_DIR environment variable
//   3. the folder saved by the setup screen, in .export-dir
//   4. the first candidate folder that holds conversations.json
//
// Nothing is guessed beyond that. If no folder qualifies the app opens a setup
// screen and asks for the path.

import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const VIEWER_DIR = path.resolve(import.meta.dirname, '..')

/** The file that must be present for a folder to count as an export. */
export const MARKER_FILE = 'conversations.json'

/** Where the setup screen saves its choice. */
export const CONFIG_PATH = path.join(VIEWER_DIR, '.export-dir')

/** Folders searched when nothing else says where the export is. */
export function candidateRoots() {
  return [
    process.cwd(),
    path.resolve(VIEWER_DIR, '..'),
    path.join(VIEWER_DIR, 'export'),
    path.join(VIEWER_DIR, 'data'),
    path.resolve(VIEWER_DIR, '..', 'export'),
    path.resolve(VIEWER_DIR, '..', 'claude-data'),
  ].filter((entry, index, all) => all.indexOf(entry) === index)
}

/** Expands ~, drops quotes a paste may carry, and makes the path absolute. */
export function normalizePath(input) {
  let value = String(input ?? '').trim()
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim()
  }
  value = value.replace(/\\ /g, ' ')
  if (value === '~') value = os.homedir()
  else if (value.startsWith('~/')) value = path.join(os.homedir(), value.slice(2))
  return value ? path.resolve(value) : ''
}

export async function holdsExport(folder) {
  if (!folder) return false
  try {
    const stat = await fsp.stat(path.join(folder, MARKER_FILE))
    return stat.isFile()
  } catch {
    return false
  }
}

async function readSavedRoot() {
  try {
    return normalizePath(await fsp.readFile(CONFIG_PATH, 'utf8'))
  } catch {
    return ''
  }
}

export async function saveRoot(folder) {
  await fsp.writeFile(CONFIG_PATH, `${folder}\n`, 'utf8')
}

/**
 * Resolves the export folder. Returns the folder and how it was chosen, or an
 * empty folder with the list of places that were tried.
 */
export async function resolveExportRoot({ explicit } = {}) {
  const fromFlag = normalizePath(explicit)
  if (fromFlag) {
    return { root: fromFlag, source: 'flag', valid: await holdsExport(fromFlag), tried: [fromFlag] }
  }

  const fromEnv = normalizePath(process.env.CLAUDE_EXPORT_DIR)
  if (fromEnv) {
    return {
      root: fromEnv,
      source: 'environment',
      valid: await holdsExport(fromEnv),
      tried: [fromEnv],
    }
  }

  const saved = await readSavedRoot()
  if (saved && (await holdsExport(saved))) {
    return { root: saved, source: 'saved', valid: true, tried: [saved] }
  }

  const tried = candidateRoots()
  for (const candidate of tried) {
    if (await holdsExport(candidate)) {
      return { root: candidate, source: 'found', valid: true, tried }
    }
  }

  return { root: '', source: 'none', valid: false, tried: saved ? [saved, ...tried] : tried }
}
