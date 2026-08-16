import { Loader2, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { CopyReference } from '@/components/CopyReference'
import { formatBytes, formatCount, formatDateTime } from '@/lib/format'
import { jqOf, pointerOf } from '@/lib/reference'
import { HIT_LIMIT } from '@/lib/exportData'
import type { SearchHit, SearchProgress, SearchResult } from '@/lib/exportData'

type Props = {
  query: string
  path: string
  running: boolean
  progress: SearchProgress | null
  result: SearchResult | null
  error: string | null
  onOpen: (hit: SearchHit) => void
}

export function SearchView({ query, path, running, progress, result, error, onOpen }: Props) {
  const percent = progress?.total ? Math.round((progress.bytesRead / progress.total) * 100) : 0

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight md:text-2xl">
          <Search className="size-5 text-primary" />
          {query}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every message in the export. Words match in any order. Wrap the whole query in double
          quotes to match that phrase exactly.
        </p>
      </header>

      {running ? (
        <div className="mb-6 space-y-2">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {progress
              ? `${formatBytes(progress.bytesRead)} of ${formatBytes(progress.total)} read, ${formatCount(progress.hits, 'hit')}`
              : 'Starting…'}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {result ? (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            {formatCount(result.hits.length, 'hit')} in{' '}
            {formatCount(result.conversationsMatched, 'conversation')}.
            {result.truncated
              ? ` The search stopped at ${HIT_LIMIT.toLocaleString()} hits. ${formatCount(result.conversationsSkipped, 'more conversation')} held the words but stayed closed. Add a word to narrow the search.`
              : ''}
          </p>
          <Separator className="mb-4" />
          <div className="space-y-3">
            {result.hits.map((hit, hitIndex) => (
              <Hit key={`${hit.meta.uuid}-${hit.messageIndex}-${hitIndex}`} hit={hit} path={path} onOpen={onOpen} />
            ))}
          </div>
          {result.hits.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Nothing matched.</p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

function Hit({
  hit,
  path,
  onOpen,
}: {
  hit: SearchHit
  path: string
  onOpen: (hit: SearchHit) => void
}) {
  const tokens: (string | number)[] =
    hit.field === 'message'
      ? [hit.meta.index, 'chat_messages', hit.messageIndex]
      : [hit.meta.index, hit.field === 'title' ? 'name' : 'summary']

  const label =
    hit.field === 'message'
      ? `${hit.sender} message ${hit.messageIndex + 1} of conversation "${hit.meta.name}"; message uuid ${hit.messageUuid}`
      : `${hit.field} of conversation "${hit.meta.name}"; uuid ${hit.meta.uuid}`

  return (
    <div className="group rounded-xl border bg-card p-3">
      {/* The title takes its own line on a phone. Side by side, it wraps to one
          word per line and the row becomes unreadable. */}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
        <button
          onClick={() => onOpen(hit)}
          className="min-w-0 flex-1 text-left text-sm font-medium hover:underline"
        >
          {hit.meta.name || 'Untitled conversation'}
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant="ghost" className="shrink-0 font-mono text-[11px]">
            {hit.sender}
          </Badge>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatDateTime(hit.created_at)}
          </span>
          <span className="shrink-0 transition-opacity max-md:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
            <CopyReference
              size="xs"
              label="Copy"
              reference={{
                path,
                pointer: pointerOf(...tokens),
                jq: jqOf(...tokens),
                label,
              }}
            />
          </span>
        </div>
      </div>
      <button onClick={() => onOpen(hit)} className="mt-2 block w-full text-left">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {hit.snippet.before}
          <mark className="rounded bg-primary/25 px-0.5 text-foreground">{hit.snippet.match}</mark>
          {hit.snippet.after}
        </p>
      </button>
    </div>
  )
}
