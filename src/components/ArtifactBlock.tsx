import { Markdown, PlainText } from '@/components/Markdown'
import { cn } from '@/lib/utils'

/**
 * Artifact media type mapped to the language name highlight.js knows. A code
 * artifact is absent because it carries its own `language` field instead.
 *
 * HTML and SVG are shown as source on purpose. This viewer reads an export from
 * an untrusted transcript, so nothing here is ever injected into the page.
 */
const TYPE_LANGUAGE: Record<string, string> = {
  'application/vnd.ant.react': 'jsx',
  'text/html': 'html',
  'image/svg+xml': 'xml',
}

/** Height cap so one artifact cannot take over the page. */
const BOX = 'max-h-[32rem] min-w-0 overflow-auto'

/** Every field is optional in the export, so read one only when it is a string. */
function textField(source: Record<string, unknown>, key: string): string | null {
  const value = source[key]
  return typeof value === 'string' ? value : null
}

/** A fence info string is one word. Anything else would break the fence. */
function fenceLanguage(raw: string | null): string {
  return raw ? raw.trim().toLowerCase().replace(/[^a-z0-9+#._-]/g, '') : ''
}

/**
 * The fence has to outrun the longest backtick run in the body. A shorter one
 * lets the artifact close its own code block early and spill out as prose.
 */
function fenced(body: string, language: string): string {
  const longest = (body.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0)
  const ticks = '`'.repeat(Math.max(3, longest + 1))
  return `${ticks}${language}\n${body}\n${ticks}`
}

function Json({ value }: { value: unknown }) {
  return (
    <PlainText className="max-h-96 overflow-auto font-mono text-xs">
      {JSON.stringify(value ?? {}, null, 2)}
    </PlainText>
  )
}

function Code({ body, language, className }: { body: string; language: string; className?: string }) {
  return (
    <div className={cn(BOX, className)}>
      <Markdown className="prose-pre:my-0">{fenced(body, language)}</Markdown>
    </div>
  )
}

/** One side of an update. The label is the export's own field name. */
function Replacement({
  label,
  body,
  language,
  tone,
}: {
  label: string
  body: string
  language: string
  tone: string
}) {
  return (
    <div>
      <p className={cn('mb-1 font-mono text-[11px] font-medium', tone)}>{label}</p>
      <div className="max-h-64 min-w-0 overflow-auto">
        <Markdown className="prose-pre:my-0">{fenced(body, language)}</Markdown>
      </div>
    </div>
  )
}

/**
 * The body of an `artifacts` tool call. An artifact is the common tool block in
 * this export and it carries real source, so it gets the same treatment as a
 * code fence in a message rather than one preformatted blob.
 */
export function ArtifactBody({ input }: { input: unknown }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return <Json value={input} />

  const record = input as Record<string, unknown>
  const language = fenceLanguage(textField(record, 'language'))
  const oldStr = textField(record, 'old_str')
  const newStr = textField(record, 'new_str')

  // An update carries the edit in place of the artifact, so show both sides.
  if (oldStr !== null || newStr !== null) {
    return (
      <div className="space-y-3">
        {oldStr !== null ? (
          <Replacement
            label="old_str"
            body={oldStr}
            language={language}
            tone="text-rose-600 dark:text-rose-400"
          />
        ) : null}
        {newStr !== null ? (
          <Replacement
            label="new_str"
            body={newStr}
            language={language}
            tone="text-emerald-600 dark:text-emerald-400"
          />
        ) : null}
      </div>
    )
  }

  const content = textField(record, 'content')
  if (content === null) return <Json value={input} />

  const type = textField(record, 'type')

  if (type === 'text/markdown') {
    return (
      <div className={BOX}>
        <Markdown>{content}</Markdown>
      </div>
    )
  }

  if (type === 'application/vnd.ant.code') return <Code body={content} language={language} />

  const mapped = type ? TYPE_LANGUAGE[type] : undefined
  if (mapped) return <Code body={content} language={mapped} />

  // text/plain, and any shape this viewer does not know, keep the plain text
  // they have always had.
  return <PlainText className={cn(BOX, 'font-mono text-xs')}>{content}</PlainText>
}
