// Builds the reference string the copy button puts on the clipboard for a
// Claude Code session.
//
// The claude.ai side addresses a node with an RFC 6901 JSON Pointer, because
// that export is one JSON array. A session is JSON Lines, where a pointer
// addresses nothing at all, so the location here is a line number:
//
//   @file:/Users/you/.claude/projects/<dir>/<uuid>.jsonl @ line 412 (assistant message; uuid 8c18...)
//
// Same shape as the pointer form beside it: absolute path, the location, then a
// parenthesised label. The label carries the record uuid, because Claude Code
// appends to a live session and the uuid finds the record again whatever the
// line has become.

import { jqCommand, referenceLine, type Reference } from './reference'
import type { CodeToolCall, CodeTurn } from './codeData'
import type { CodeSearchHit, CodeSession } from './codeTypes'

export type CodeReference = {
  /** Tells the shared copy button which of the two formats this is. */
  kind: 'code'
  /** Absolute path of the .jsonl file. */
  path: string
  /**
   * One based, the line a person and an editor both count from. Null names the
   * whole file. Every caller passes a zero based index, so the constructors
   * below do the conversion once rather than at each call site.
   */
  line: number | null
  /** Record uuid. Empty on a record that carries none, such as `ai-title`. */
  uuid: string
  /** Block id inside the record, set only for a tool call. */
  toolUseId: string
  /** What the node is, for example `assistant message`. */
  label: string
}

/** Either format. The copy button takes this and dispatches on `kind`. */
export type AnyReference = Reference | CodeReference

export const isCodeReference = (reference: AnyReference): reference is CodeReference =>
  'kind' in reference && reference.kind === 'code'

/** Where a session sits on disk, for a header and for a copied reference. */
export function sessionFilePath(root: string, dir: string, id: string): string {
  const file = `projects/${dir}/${id}.jsonl`
  return root ? `${root.replace(/\/$/, '')}/${file}` : file
}

// Constructors. Each takes the display record the view already holds.

/** The whole file, with no line. `records` is shown only when it is known. */
export function sessionReference(
  path: string,
  session: Pick<CodeSession, 'title' | 'id'>,
  records?: number | null,
): CodeReference {
  const title = session.title || 'Untitled'
  const count = typeof records === 'number' ? `; ${records} records` : ''
  return {
    kind: 'code',
    path,
    line: null,
    // The file is named after the session, so repeating the id in the label
    // would only make the line longer.
    uuid: '',
    toolUseId: '',
    label: `session "${title}"${count}`,
  }
}

/** One record. `line` is the zero based index /api/cc/lines hands back. */
export function messageReference(
  path: string,
  node: { line: number; uuid: string; role: string },
): CodeReference {
  return {
    kind: 'code',
    path,
    line: node.line + 1,
    uuid: node.uuid,
    toolUseId: '',
    label: `${node.role || 'unknown'} message`,
  }
}

export const turnReference = (path: string, turn: CodeTurn): CodeReference =>
  messageReference(path, turn)

/** A search hit, which carries the same three fields under the same names. */
export const hitReference = (path: string, hit: CodeSearchHit): CodeReference =>
  messageReference(path, hit)

/**
 * One tool call. The call is a block inside the assistant record, so the line
 * and the uuid are that record's and the block id narrows it further.
 */
export function toolCallReference(
  path: string,
  turn: Pick<CodeTurn, 'uuid'>,
  call: CodeToolCall,
): CodeReference {
  return {
    kind: 'code',
    path,
    line: call.line + 1,
    uuid: turn.uuid,
    toolUseId: call.id,
    label: `${call.name || 'unnamed'} tool call`,
  }
}

// Formatting

/**
 * A value going inside a single quoted shell word. The only way out of one is a
 * single quote, so it is closed, escaped, and reopened.
 */
const shellQuote = (value: string) => `'${value.replaceAll("'", String.raw`'\''`)}'`

/**
 * An id going inside a jq string literal. Every id in this archive is hex,
 * letters, digits, or an underscore, so anything else is dropped rather than
 * escaped. A quote or a backslash reaching the filter would break the command
 * the user is about to run in a shell.
 */
const jqId = (value: string) => value.replace(/[^A-Za-z0-9._-]/g, '')

/** The line meant for pasting into an agent prompt. */
export function codeReferenceLine(reference: CodeReference): string {
  const parts = [reference.label]
  if (reference.uuid) parts.push(`uuid ${reference.uuid}`)
  if (reference.toolUseId) parts.push(`tool_use_id ${reference.toolUseId}`)
  const at = reference.line === null ? '' : ` @ line ${reference.line}`
  return `@file:${reference.path}${at} (${parts.join('; ')})`
}

/**
 * A command that prints the same node in a terminal.
 *
 * jq reads a stream of values, so a JSONL file needs no `-s` and no `--raw`.
 * `select(.uuid==...)` is the form that survives the file being appended to.
 * Where the record carries no uuid, `input_line_number` addresses the line
 * instead, which holds because JSON Lines is one record per line.
 */
export function codeJqCommand(reference: CodeReference): string {
  const path = shellQuote(reference.path)
  const uuid = jqId(reference.uuid)
  const toolUseId = jqId(reference.toolUseId)

  if (uuid && toolUseId) {
    // `[]?` rather than `[]`, because `content` is a plain string on a typed
    // prompt and jq stops on the whole file when it cannot iterate one record.
    return `jq -c 'select(.uuid=="${uuid}") | .message.content[]? | select(.id=="${toolUseId}")' ${path}`
  }
  if (uuid) return `jq -c 'select(.uuid=="${uuid}")' ${path}`
  if (reference.line !== null) {
    return `jq -c 'select(input_line_number==${reference.line})' ${path}`
  }
  return `jq -c . ${path}`
}

// The shared copy button holds one of two formats and asks for the same two
// strings from either.

export const referenceLineOf = (reference: AnyReference): string =>
  isCodeReference(reference) ? codeReferenceLine(reference) : referenceLine(reference)

export const jqCommandOf = (reference: AnyReference): string =>
  isCodeReference(reference) ? codeJqCommand(reference) : jqCommand(reference)
