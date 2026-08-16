import { useEffect, useMemo, useState } from 'react'
import { History, Loader2, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { fetchPromptHistory } from '@/lib/codeData'
import { formatCount, formatDate } from '@/lib/format'
import type { PromptRecord } from '@/lib/codeTypes'

type Props = {
  /** A prompt carries no session id, so a row opens a search for its words. */
  onSearch: (query: string) => void
}

/** Rows drawn at once. The file holds over twelve thousand on this machine. */
const PAGE = 200

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

/** Local day, so a row never lands under a heading its own date denies. */
function dayKey(when: number): string {
  const at = new Date(when)
  if (Number.isNaN(at.getTime())) return 'unknown'
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const day = String(at.getDate()).padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}

function dayLabel(when: number): string {
  const at = new Date(when)
  return Number.isNaN(at.getTime()) ? 'Undated' : formatDate(at.toISOString())
}

function timeLabel(when: number): string {
  const at = new Date(when)
  return Number.isNaN(at.getTime()) ? '' : timeOnly.format(at)
}

/**
 * The words a row searches for. A whole prompt can run to hundreds of words and
 * every word has to be present for a match, so a long one would find nothing.
 * The opening line is what a person would type to find the session again.
 */
function searchQueryOf(display: string): string {
  const line = display
    .split('\n')
    .map((part) => part.trim())
    .find(Boolean)
  if (!line) return ''
  if (line.length <= 120) return line
  const cut = line.slice(0, 120)
  const space = cut.lastIndexOf(' ')
  return (space > 40 ? cut.slice(0, space) : cut).trim()
}

/**
 * Every prompt typed into Claude Code, newest first. The file behind it holds
 * no session id, so a row cannot open the session it came from and offers a
 * search instead. Rows are paged, because rendering twelve thousand of them at
 * once locks the tab.
 */
export function PromptsView({ onSearch }: Props) {
  const [prompts, setPrompts] = useState<PromptRecord[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(PAGE)

  useEffect(() => {
    const controller = new AbortController()
    setPrompts(null)
    setError(null)
    fetchPromptHistory(controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return
        // Newest first. The file is written in the order the prompts were sent.
        setPrompts([...loaded].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0)))
      },
      (failure) => {
        if (controller.signal.aborted) return
        setError(failure instanceof Error ? failure.message : String(failure))
      },
    )
    return () => controller.abort()
  }, [])

  const needle = filter.trim().toLowerCase()

  const matched = useMemo(() => {
    if (!prompts) return []
    if (!needle) return prompts
    return prompts.filter(
      (prompt) =>
        prompt.display?.toLowerCase().includes(needle) ||
        prompt.project?.toLowerCase().includes(needle),
    )
  }, [prompts, needle])

  // A new filter starts at the top of its own list, not part way down the last.
  useEffect(() => {
    setLimit(PAGE)
  }, [needle])

  const shown = matched.slice(0, limit)

  const groups: { key: string; label: string; rows: PromptRecord[] }[] = []
  for (const prompt of shown) {
    const key = dayKey(prompt.timestamp)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.rows.push(prompt)
    else groups.push({ key, label: dayLabel(prompt.timestamp), rows: [prompt] })
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight md:text-2xl">
          <History className="size-5 text-primary" />
          Prompt history
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every prompt typed into Claude Code on this machine, newest first, from{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">history.jsonl</code>.
          That file records the words and the folder and no session id, so a row cannot open the
          session it came from. Choosing one searches every session for its opening line instead.
        </p>
      </header>

      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          The prompt history could not be read. {error}
        </p>
      ) : null}

      {!error && prompts === null ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Reading the prompt history…
        </p>
      ) : null}

      {prompts && prompts.length === 0 && !error ? (
        <p className="py-10 text-sm text-muted-foreground">
          There is no <code className="font-mono text-xs">history.jsonl</code> in this folder, so
          there is nothing to show. Claude Code writes it the first time you send a prompt.
        </p>
      ) : null}

      {prompts && prompts.length > 0 ? (
        <>
          <Input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter prompts and folders"
            spellCheck={false}
          />
          <p className="mt-2 mb-4 text-xs text-muted-foreground">
            {needle
              ? `${formatCount(matched.length, 'prompt')} of ${prompts.length.toLocaleString()} match.`
              : `${formatCount(prompts.length, 'prompt')}.`}{' '}
            {matched.length > shown.length
              ? `Showing the newest ${shown.length.toLocaleString()}.`
              : ''}
          </p>

          <Separator className="mb-4" />

          <div className="space-y-5">
            {groups.map((group) => (
              <div key={group.key}>
                <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">{group.label}</p>
                <div className="space-y-2">
                  {group.rows.map((prompt, index) => (
                    <PromptRow
                      key={`${group.key}-${index}-${prompt.timestamp}`}
                      prompt={prompt}
                      onSearch={onSearch}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {matched.length > shown.length ? (
            <div className="mt-6 flex justify-center">
              <Button variant="outline" onClick={() => setLimit((current) => current + PAGE)}>
                Show {Math.min(PAGE, matched.length - shown.length).toLocaleString()} more
              </Button>
            </div>
          ) : null}

          {matched.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Nothing matched.</p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

function PromptRow({
  prompt,
  onSearch,
}: {
  prompt: PromptRecord
  onSearch: (query: string) => void
}) {
  const query = searchQueryOf(prompt.display ?? '')
  const pasted = Object.keys(prompt.pastedContents ?? {}).length

  return (
    <button
      onClick={() => query && onSearch(query)}
      title={query ? `Search sessions for "${query}"` : 'This prompt has no words to search for'}
      className="group block w-full rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40"
    >
      <p className="line-clamp-3 text-sm whitespace-pre-wrap break-words">
        {prompt.display || '(empty prompt)'}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="tabular-nums">{timeLabel(prompt.timestamp)}</span>
        {prompt.project ? (
          <span className="min-w-0 max-w-full truncate font-mono">{prompt.project}</span>
        ) : null}
        {pasted ? (
          <Badge variant="ghost" className="text-[11px]">
            {formatCount(pasted, 'paste')}
          </Badge>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100">
          <Search className="size-3" /> search
        </span>
      </div>
    </button>
  )
}
