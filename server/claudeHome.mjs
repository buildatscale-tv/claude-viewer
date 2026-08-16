// Works out which folder holds the Claude Code sessions.
//
// Order of precedence:
//   1. a --claude-dir flag on the command line
//   2. the CLAUDE_CONFIG_DIR environment variable
//   3. the folder saved by the setup screen, in .claude-dir
//   4. the platform default, ~/.claude
//
// The shape mirrors exportRoot.mjs, but the marker is a directory rather than a
// file, and there is no candidate search. Claude Code writes to one place per
// machine, so a search would only guess at somebody else's home folder.

import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { normalizePath } from './exportRoot.mjs'

const VIEWER_DIR = path.resolve(import.meta.dirname, '..')

/** The directory that must be present for a folder to count as a Claude home. */
export const MARKER_DIR = 'projects'

/** Where the setup screen saves its choice. */
export const CONFIG_PATH = path.join(VIEWER_DIR, '.claude-dir')

/**
 * The default location on this machine. os.homedir() answers on macOS, Linux,
 * and Windows alike. USERPROFILE is the fallback for a Windows service account
 * where homedir() comes back empty.
 */
export function defaultClaudeDir() {
  const home = os.homedir() || process.env.USERPROFILE || ''
  return home ? path.join(home, '.claude') : ''
}

/** True when the folder holds a projects directory. A fresh install has an empty one. */
export async function holdsSessions(folder) {
  if (!folder) return false
  try {
    const stat = await fsp.stat(path.join(folder, MARKER_DIR))
    return stat.isDirectory()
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

export async function saveClaudeDir(folder) {
  await fsp.writeFile(CONFIG_PATH, `${folder}\n`, 'utf8')
}

/**
 * The resolved form of the folder, which is what every path check compares
 * against. A symlinked home folder is common, and comparing a served file
 * against the unresolved root would reject every one of them.
 */
async function realOrEmpty(folder) {
  if (!folder) return ''
  try {
    return await fsp.realpath(folder)
  } catch {
    return ''
  }
}

async function describe(root, source, tried) {
  const valid = await holdsSessions(root)
  return {
    root,
    realRoot: valid ? await realOrEmpty(root) : '',
    source,
    valid,
    tried,
    platform: process.platform,
  }
}

/**
 * Resolves the Claude home folder. Returns the folder, the resolved form of it,
 * and how it was chosen.
 */
export async function resolveClaudeHome({ explicit } = {}) {
  const fromFlag = normalizePath(explicit)
  if (fromFlag) return describe(fromFlag, 'flag', [fromFlag])

  const fromEnv = normalizePath(process.env.CLAUDE_CONFIG_DIR)
  if (fromEnv) return describe(fromEnv, 'environment', [fromEnv])

  const saved = await readSavedRoot()
  if (saved && (await holdsSessions(saved))) return describe(saved, 'saved', [saved])

  const fallback = defaultClaudeDir()
  const tried = saved ? [saved, fallback] : [fallback]
  if (fallback && (await holdsSessions(fallback))) return describe(fallback, 'default', tried)

  return { root: '', realRoot: '', source: 'none', valid: false, tried, platform: process.platform }
}
