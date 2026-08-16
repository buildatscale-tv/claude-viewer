// Builds the reference string that the copy button puts on the clipboard.
//
// The point of a reference is that it can be pasted into an agent later and
// still resolve, so it carries three things: the absolute path of the file, a
// JSON Pointer to the exact node, and enough naming to find the node again if a
// newer export shifts the array positions.

export type Reference = {
  /** Absolute path of the file holding the node. */
  path: string
  /** RFC 6901 pointer, for example /487/chat_messages/12. */
  pointer: string
  /** Equivalent jq path, for example .[487].chat_messages[12]. */
  jq: string
  /** Short description of what the node is. */
  label: string
}

const escapeToken = (token: string) => token.replace(/~/g, '~0').replace(/\//g, '~1')

export function pointerOf(...tokens: (string | number)[]): string {
  return tokens.map((token) => `/${escapeToken(String(token))}`).join('')
}

export function jqOf(...tokens: (string | number)[]): string {
  return (
    '.' +
    tokens
      .map((token) => (typeof token === 'number' ? `[${token}]` : `["${token}"]`))
      .join('')
      .replace(/^\["([A-Za-z_][A-Za-z0-9_]*)"\]/, '$1')
  )
}

/** The line meant for pasting into an agent prompt. */
export function referenceLine(reference: Reference): string {
  return `@file:${reference.path} @ ${reference.pointer} (JSON Pointer; ${reference.label})`
}

/** A command that prints the same node in a terminal. */
export function jqCommand(reference: Reference): string {
  return `jq '${reference.jq}' '${reference.path}'`
}
