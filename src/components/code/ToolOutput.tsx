// The pieces every tool call is drawn from: the fold a block sits in, the
// clamp that keeps a result from taking over the page, and the loader for an
// output that overflowed to a sidecar file.
//
// Tool output is the bulk of the bytes in a real session. One rspec run in the
// fixture is 18 KB and a Read of a large file is far more, so nothing is drawn
// in full without a control that says how much is held back. Nothing is ever
// cut without saying so.
//
// No `dangerouslySetInnerHTML` anywhere. HTML and SVG in a tool result are
// shown as source, the same rule ArtifactBlock follows.

import { useMemo, useState } from 'react'
import { ChevronRight, Loader2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Markdown, PlainText } from '@/components/Markdown'
import { fetchToolResult, type PersistedOutput } from '@/lib/codeData'
import { formatBytes, formatCount } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Lines of tool output shown before the expand control takes over. */
export const CLAMP_LINES = 40

const encoder = new TextEncoder()

/**
 * A collapsible block, matching the treatment MessageCard gives a tool block on
 * the claude.ai side. Radix drops the content while it is closed, so an
 * expensive body costs nothing until the row is opened.
 */
export function Fold({
  icon,
  title,
  aside,
  tone,
  defaultOpen = false,
  children,
}: {
  icon?: React.ReactNode
  title: React.ReactNode
  /** Kept to the right of the row, outside the truncation. */
  aside?: React.ReactNode
  tone: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn('rounded-lg border', tone)}>
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium">
        <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')} />
        {icon}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {aside ? <span className="shrink-0 text-[11px] font-normal">{aside}</span> : null}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-3 border-t px-3 py-2">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** A small label above a body, so stdout and stderr are never confused. */
export function Labelled({
  label,
  tone,
  children,
}: {
  label: string
  tone?: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <p className={cn('mb-1 font-mono text-[11px] font-medium text-muted-foreground', tone)}>
        {label}
      </p>
      {children}
    </div>
  )
}

/**
 * Text clamped to CLAMP_LINES, with a control that states what is behind it.
 *
 * The byte count is measured, not guessed, because the whole point of the
 * control is to say how much output the row is holding back.
 */
export function ClampedText({
  text,
  mono = true,
  className,
}: {
  text: string
  mono?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const shape = useMemo(() => {
    const lines = text.split('\n')
    return {
      count: lines.length,
      bytes: encoder.encode(text).length,
      head: lines.slice(0, CLAMP_LINES).join('\n'),
    }
  }, [text])

  if (!text) return null
  const clamped = shape.count > CLAMP_LINES

  return (
    <div className="min-w-0">
      <PlainText
        className={cn(
          'max-h-96 overflow-auto text-xs',
          mono && 'font-mono',
          !mono && 'text-sm',
          className,
        )}
      >
        {clamped && !open ? shape.head : text}
      </PlainText>
      {clamped ? (
        <Button
          variant="ghost"
          size="xs"
          className="mt-1 text-muted-foreground"
          onClick={() => setOpen(!open)}
        >
          {open
            ? `Show the first ${CLAMP_LINES} lines`
            : `Show all ${formatCount(shape.count, 'line')} (${formatBytes(shape.bytes)})`}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * A fence long enough to outrun the longest backtick run in the body. A shorter
 * one lets the body close its own code block early and spill out as prose.
 * ArtifactBlock solves the same problem for an artifact and keeps its copy
 * private, so this is the second use rather than a second answer.
 */
function fenced(body: string, language: string): string {
  const longest = (body.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0)
  const ticks = '`'.repeat(Math.max(3, longest + 1))
  return `${ticks}${language}\n${body}\n${ticks}`
}

/**
 * Source with highlighting. Only for a tool **input**, which is small. A result
 * goes through ClampedText, because highlighting a megabyte of log output
 * would lock the tab for no gain.
 */
export function CodeFence({
  body,
  language,
  className,
}: {
  body: string
  language: string
  className?: string
}) {
  return (
    <div className={cn('max-h-96 min-w-0 overflow-auto', className)}>
      <Markdown className="prose-pre:my-0">{fenced(body, language)}</Markdown>
    </div>
  )
}

/** Raw JSON, for an input or a result this build has no better shape for. */
export function JsonBlock({ value }: { value: unknown }) {
  const text = useMemo(() => {
    try {
      return JSON.stringify(value ?? null, null, 2) ?? ''
    } catch {
      // A cyclic or otherwise unserialisable value must not blank the row.
      return String(value)
    }
  }, [value])
  return <ClampedText text={text} />
}

/** An error the view shows in place. This app never opens a dialog for one. */
export function InlineError({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

/**
 * An image block. A pasted screenshot arrives as base64 in the record, so it is
 * drawn from a data url. Anything else says the bytes are not in the session
 * file, because a broken image icon tells the reader nothing.
 */
export function InlineImage({
  mediaType,
  data,
  url,
  note,
}: {
  mediaType: string
  data: string
  url: string
  /** Shown in place of the image when there are no bytes to draw. */
  note?: string
}) {
  const [failed, setFailed] = useState(false)
  const type = mediaType || 'image/png'

  if (data && !failed) {
    return (
      <figure className="min-w-0">
        <img
          src={`data:${type};base64,${data}`}
          alt={`Image in the session, ${type}`}
          className="max-h-96 max-w-full rounded-lg border object-contain"
          onError={() => setFailed(true)}
        />
        <figcaption className="mt-1 text-[11px] text-muted-foreground">
          {type} · {formatBytes(Math.floor((data.length * 3) / 4))} in the session file
        </figcaption>
      </figure>
    )
  }

  return (
    <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
      {failed
        ? 'The image bytes in this record did not decode.'
        : (note ?? 'The image bytes are not in the session file.')}
      {url ? <span className="block break-all font-mono">{url}</span> : null}
    </p>
  )
}

/**
 * The sidecar an oversized tool result was written to. Fetched on a press
 * rather than on expand, so opening a row to read the command never pulls a
 * file that can run to megabytes. The size is known before the fetch, so the
 * control can say what it costs.
 */
export function SidecarOutput({
  dir,
  id,
  persisted,
}: {
  dir: string
  id: string
  persisted: PersistedOutput
}) {
  const [text, setText] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const size =
    persisted.size !== null
      ? formatBytes(persisted.size)
      : persisted.characters !== null
        ? `${persisted.characters.toLocaleString()} characters`
        : 'an unknown size'

  async function load() {
    setLoading(true)
    setError(null)
    try {
      setText(await fetchToolResult(dir, id, persisted.name))
    } catch (failure) {
      setError(String(failure))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <p className="text-[11px] text-muted-foreground">
        This output was too large for the session file and was written beside it, to{' '}
        <span className="font-mono break-all">{persisted.name}</span>.
      </p>
      {text === null ? (
        <Button variant="outline" size="xs" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : null}
          {loading ? 'Reading the sidecar' : `Load the full output (${size})`}
        </Button>
      ) : (
        <ClampedText text={text} />
      )}
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  )
}
