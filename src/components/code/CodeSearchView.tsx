import { Loader2, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { formatBytes, formatCount, formatDateTime } from '@/lib/format'
import type { CodeSearchDone, CodeSearchHit, CodeSearchProgress } from '@/lib/codeTypes'

type Props = {
  query: string
  running: boolean
  /** The last progress record of the stream, or null before the first one. */
  progress: CodeSearchProgress | null
  hits: CodeSearchHit[]
  /** Set once the stream closes, carrying the totals and whether it was cut. */
  done: CodeSearchDone | null
  error: string | null
  onOpen: (hit: CodeSearchHit) => void
}

/**
 * The words the server matched on, so the snippet can point at them. Same rule
 * the search itself uses: a query in double quotes is one phrase, anything else
 * is words that may appear in any order.
 */
function termsOf(query: string): string[] {
  const trimmed = query.trim()
  if (trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const phrase = trimmed.slice(1, -1).trim()
    return phrase ? [phrase.toLowerCase()] : []
  }
  return trimmed
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase())
}

type Piece = { text: string; match: boolean }

/**
 * Splits a snippet into plain and matched runs. The server sends the snippet as
 * one string rather than a before, match, and after triple, so the marking is
 * done here from the same words.
 */
function piecesOf(snippet: string, terms: string[]): Piece[] {
  if (!terms.length) return [{ text: snippet, match: false }]
  const lower = snippet.toLowerCase()
  const pieces: Piece[] = []
  let at = 0

  while (at < snippet.length) {
    let start = -1
    let length = 0
    for (const term of terms) {
      const found = lower.indexOf(term, at)
      if (found < 0) continue
      if (start < 0 || found < start || (found === start && term.length > length)) {
        start = found
        length = term.length
      }
    }
    if (start < 0) {
      pieces.push({ text: snippet.slice(at), match: false })
      break
    }
    if (start > at) pieces.push({ text: snippet.slice(at, start), match: false })
    pieces.push({ text: snippet.slice(start, start + length), match: true })
    at = start + length
  }

  return pieces
}

/**
 * Results of a search across every session. Unlike the export search, these
 * arrive over a stream while the server is still reading, so the list grows
 * under the reader and the progress line says how far it has got.
 */
export function CodeSearchView({ query, running, progress, hits, done, error, onOpen }: Props) {
  const terms = termsOf(query)
  const percent = progress?.filesTotal
    ? Math.round((progress.filesDone / progress.filesTotal) * 100)
    : 0

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-4">
        <h1 className="flex items-start gap-2 text-xl font-semibold tracking-tight md:text-2xl">
          <Search className="mt-1 size-5 shrink-0 text-primary" />
          <span className="min-w-0 break-words">{query}</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every session on this machine. The scan runs on the server and results appear as they are
          found. Words match in any order. Wrap the whole query in double quotes to match that
          phrase exactly. Tool input and output are left out.
        </p>
      </header>

      {running ? (
        <div className="mb-6 space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <Loader2 className="size-4 shrink-0 animate-spin" />
            {progress
              ? `${progress.filesDone.toLocaleString()} of ${progress.filesTotal.toLocaleString()} sessions read, ${formatBytes(progress.bytes)} scanned`
              : 'Starting…'}
            <span className="tabular-nums">· {formatCount(hits.length, 'hit')} so far</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {done ? (
        <p className="mb-4 text-sm text-muted-foreground">
          {formatCount(done.hits, 'hit')} in {formatCount(done.sessionsMatched, 'session')}.
          {done.truncated
            ? ` The search stopped early. ${formatCount(done.sessionsSkipped, 'more session')} held the words and stayed unread. Add a word to narrow it.`
            : ''}
        </p>
      ) : null}

      {hits.length ? <Separator className="mb-4" /> : null}

      <div className="space-y-3">
        {hits.map((hit, index) => (
          <Hit key={`${hit.dir}/${hit.id}#${hit.line}-${index}`} hit={hit} terms={terms} onOpen={onOpen} />
        ))}
      </div>

      {!running && !error && hits.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Nothing matched.</p>
      ) : null}
    </div>
  )
}

function Hit({
  hit,
  terms,
  onOpen,
}: {
  hit: CodeSearchHit
  terms: string[]
  onOpen: (hit: CodeSearchHit) => void
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      {/* The title takes its own line on a phone. Side by side, it wraps to one
          word per line and the row becomes unreadable. */}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
        <button
          onClick={() => onOpen(hit)}
          className="min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline"
        >
          {hit.title || 'Untitled session'}
        </button>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge variant="ghost" className="font-mono text-[11px]">
            {hit.role}
          </Badge>
          {hit.field === 'text' ? null : (
            <Badge variant="ghost" className="font-mono text-[11px]">
              {hit.field}
            </Badge>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">line {hit.line + 1}</span>
          {hit.when ? (
            <span className="text-xs text-muted-foreground">{formatDateTime(hit.when)}</span>
          ) : null}
        </div>
      </div>

      <button onClick={() => onOpen(hit)} className="mt-2 block w-full text-left">
        <p className="text-sm leading-relaxed break-words text-muted-foreground">
          {piecesOf(hit.snippet, terms).map((piece, index) =>
            piece.match ? (
              <mark key={index} className="rounded bg-primary/25 px-0.5 text-foreground">
                {piece.text}
              </mark>
            ) : (
              <span key={index}>{piece.text}</span>
            ),
          )}
        </p>
      </button>

      {/* The folder name, not a path. It is a lossy encoding of the working
          directory, so it is shown as the id it is. */}
      <p className="mt-2 truncate font-mono text-[11px] text-muted-foreground">{hit.dir}</p>
    </div>
  )
}
