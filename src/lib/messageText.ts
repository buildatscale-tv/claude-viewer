import type { ChatMessage, ContentBlock } from './types'

/** Blocks that carry no information worth showing. */
export const HIDDEN_BLOCKS = new Set(['token_budget'])

export function blockToText(block: ContentBlock): string {
  if (typeof block.text === 'string') return block.text
  if (typeof block.thinking === 'string') return block.thinking
  return ''
}

/**
 * The message as markdown, for the copy button.
 *
 * Text blocks only. A thinking block is private reasoning, and the UI keeps it
 * folded away, so it does not belong in a paste. The `text` field of the export
 * cannot stand in for this: where a message has a thinking block, that field
 * starts with the thinking and reads as if Claude said it. The field is used
 * only when the message carries no text block at all.
 */
export function messageToText(message: ChatMessage): string {
  const fromBlocks = (message.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .filter(Boolean)
    .join('\n\n')
  return fromBlocks || message.text || ''
}
