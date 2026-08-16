// A Claude Code session as a markdown document, for the copy button and the
// download.
//
// It lives outside the view for the same reason conversationMarkdown does, only
// more so. The session list paginates to the last 200 records, and the biggest
// session on this machine is 76.7 MB, so the text can never come from the DOM.
// `readSessionMarkdown` reads the whole file first and reports progress while
// it does.
//
// Thinking is left out, matching conversationMarkdown. The UI keeps it folded
// because it is private reasoning rather than part of the reply, and a paste
// that opens with it reads as if Claude said it.

import { conversationFileName } from './conversationMarkdown'
import { threadOf, type CodeToolCall, type CodeTurn, type SessionReader, type SessionThread } from './codeData'
import type { CodeSession } from './codeTypes'

/** Everything the document reads off the catalog record. */
type SessionMeta = Pick<CodeSession, 'title' | 'id' | 'first' | 'last'>

/**
 * The fence has to outrun the longest backtick run in the body. A shorter one
 * lets a tool input close its own code block early and spill out as prose.
 * ArtifactBlock solves the same problem the same way, and the two should share
 * one helper once a file exists that both may import.
 */
function fenced(body: string, language: string): string {
  const longest = (body.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0)
  const ticks = '`'.repeat(Math.max(3, longest + 1))
  return `${ticks}${language}\n${body}\n${ticks}`
}

/** A fence info string is one word. Anything else would break the fence. */
const fenceWord = (raw: string) => raw.trim().replace(/[^A-Za-z0-9+#._-]/g, '')

/** One tool call: the name, then its input as a fence labelled with the name. */
export function toolCallMarkdown(call: CodeToolCall): string {
  const name = call.name || 'unnamed'
  const input =
    typeof call.input === 'string' ? call.input : JSON.stringify(call.input ?? {}, null, 2)
  return `**${name}**\n\n${fenced(input, fenceWord(name))}`
}

/**
 * The body of one record, with no speaker heading.
 *
 * Only this record. A tool result arrives on a later record, and an attachment
 * or an api_error note is folded onto this turn for display but was written by
 * a record of its own, so none of them belong in a copy of this message.
 */
export function turnMarkdown(turn: CodeTurn): string {
  const parts: string[] = []

  for (const block of turn.blocks) {
    if (block.kind === 'text') {
      if (block.text.trim()) parts.push(block.text.trim())
    } else if (block.kind === 'image') {
      // Named rather than embedded. A base64 payload would swamp the document.
      parts.push(`_(image${block.mediaType ? `, ${block.mediaType}` : ''})_`)
    } else if (block.kind === 'unknown') {
      parts.push(`_(${block.type || 'unnamed'} block)_`)
    }
  }

  for (const call of turn.toolCalls) parts.push(toolCallMarkdown(call))

  return parts.join('\n\n')
}

/** A metadata line, dropped when the value is unknown. */
const field = (name: string, value: string) => (value ? [`- ${name}: ${value}`] : [])

/** The date span. One line when the session opened and closed on one moment. */
function dateField(first: string, last: string): string[] {
  if (!first && !last) return []
  if (!first || !last || first === last) return field('Date', first || last)
  return field('Date', `${first} to ${last}`)
}

const unique = (values: string[]) => [...new Set(values.filter(Boolean))]

/**
 * The whole session as markdown: title, a metadata block, then one heading per
 * turn. Pass a thread built from every line for a download, or from the window
 * on screen for a copy.
 */
export function sessionMarkdown(session: SessionMeta, thread: SessionThread): string {
  const turns = thread.items.flatMap((item) => (item.kind === 'turn' ? [item.turn] : []))
  const lines: string[] = [`# ${session.title || 'Untitled session'}`, '']

  // The folder name under projects/ is a lossy encoding of the working
  // directory, so the path is only ever the cwd a record carried. Where no
  // record carried one the line is dropped rather than guessed at.
  lines.push(
    ...field('Project', thread.summary.cwd),
    ...field('Branch', unique(turns.map((turn) => turn.gitBranch)).join(', ')),
    ...field('Model', unique(turns.map((turn) => turn.model)).join(', ')),
    ...dateField(session.first || thread.summary.first || '', session.last || thread.summary.last || ''),
    ...field('Session', session.id),
  )
  lines.push('')

  for (const item of thread.items) {
    if (item.kind === 'compact') {
      // The single most useful marker in a long session. Everything above it
      // was summarised away, so a reader has to see where that happened.
      lines.push('---', '', '_Context compacted here._', '')
      continue
    }
    if (item.kind !== 'turn') continue
    const body = turnMarkdown(item.turn)
    if (!body) continue
    lines.push(`## ${item.turn.role === 'assistant' ? 'Claude' : 'You'}`, '', body, '')
  }

  return lines.join('\n')
}

/**
 * The whole session, read from the file rather than from the window on screen.
 *
 * The download has to cover every turn, and pagination holds most of them back,
 * so this reads all of it. `onProgress` is called per chunk with lines done and
 * lines total, because a large session takes long enough that a silent button
 * looks broken.
 */
export async function readSessionMarkdown(
  session: SessionMeta,
  reader: Pick<SessionReader, 'readAll'>,
  onProgress?: (linesDone: number, totalLines: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const window = await reader.readAll(onProgress, signal)
  return sessionMarkdown(session, threadOf(window))
}

/**
 * Name of the downloaded file, for example
 * 2026-07-14-fix-the-connection-pool.md.
 *
 * conversationFileName does the work, so a session and a conversation land in a
 * downloads folder under the same name shape. An untitled session falls back to
 * its id, which still tells two apart on disk.
 */
export function sessionFileName(session: SessionMeta): string {
  return conversationFileName({
    name: session.title,
    uuid: session.id,
    created_at: session.first ?? '',
  })
}
