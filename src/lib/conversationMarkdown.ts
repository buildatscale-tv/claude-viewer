// A conversation as a markdown document, for the copy button and the download.
//
// It lives outside the view because the download writes every message while the
// list only renders a page at a time, so the text cannot come from the DOM.

import { messageToText } from './messageText'
import type { ChatMessage, ConversationMeta } from './types'

/** Everything the markdown body reads. A full conversation record fits too. */
type BodyMeta = Pick<ConversationMeta, 'name' | 'summary'>

/** Everything the file name reads. */
type NameMeta = Pick<ConversationMeta, 'name' | 'uuid' | 'created_at'>

/** Longest slug allowed, so a wordy title cannot make an unwieldy file name. */
const SLUG_MAX = 80

/**
 * The summary as a markdown section. Nearly every summary in the export opens
 * with its own bold "Conversation Overview" line, so that line gives way to a
 * real heading rather than sitting under one.
 */
function summarySection(summary: string): string[] {
  const body = summary
    .trim()
    .replace(/^\*\*conversation overview\*\*\s*/i, '')
    .trim()
  return body ? ['## Conversation Overview', '', body, ''] : []
}

/** The whole conversation as markdown: title, overview, then every message. */
export function conversationMarkdown(meta: BodyMeta, messages: ChatMessage[]): string {
  return [
    `# ${meta.name || 'Untitled conversation'}`,
    '',
    ...summarySection(meta.summary),
    ...messages.flatMap((message) => [
      `## ${message.sender === 'human' ? 'You' : 'Claude'}`,
      '',
      messageToText(message),
      '',
    ]),
  ].join('\n')
}

/** Lowercase, hyphen joined, safe on every filesystem. */
function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '')
}

/** The date part of an ISO timestamp, without shifting it into local time. */
function isoDate(value: string): string {
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(value ?? '')
  if (iso) return iso[0]
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? 'undated' : parsed.toISOString().slice(0, 10)
}

/**
 * Name of the downloaded file, for example
 * 2026-08-13-new-tub-spout-weep-hole-dripping.md. An untitled conversation
 * falls back to its uuid, which still tells the two apart on disk.
 */
export function conversationFileName(meta: NameMeta): string {
  const slug = slugify(meta.name) || slugify(meta.uuid) || 'conversation'
  return `${isoDate(meta.created_at)}-${slug}.md`
}
