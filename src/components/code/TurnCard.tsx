// One turn of a Claude Code session, in the card treatment MessageCard gives a
// claude.ai message. Text goes through the same Markdown renderer, thinking
// stays folded, and tool calls hang off the turn that made them.
//
// The three record types that are not turns render here too, because each one
// belongs to a place in the run rather than to a list of its own. An api_error
// is an inline note, a turn_duration has already folded into the turn header,
// and a compact_boundary is a divider across the whole column. The divider is
// the single most useful marker in a long session, so it is drawn as one.

import { Brain, FileText, Paperclip, Scissors, Timer, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { CopyReference } from '@/components/CopyReference'
import { Markdown } from '@/components/Markdown'
import { turnReference } from '@/lib/codeReference'
import { turnMarkdown } from '@/lib/sessionMarkdown'
import { Fold, InlineImage, JsonBlock } from '@/components/code/ToolOutput'
import { ToolCallBlock } from '@/components/code/ToolCallBlock'
import { formatDuration, shortModel } from '@/components/code/ToolText'
import type { CodeAttachmentNote, CodeNote, CodeTurn, CompactBoundary } from '@/lib/codeData'
import { formatCount, formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

/** The readable part of a note. An api_error nests its reason under `error`. */
function noteText(note: CodeNote): string {
  if (note.content) return note.content
  const error = note.record.error
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const cause = (error as { cause?: { code?: unknown; path?: unknown } }).cause
    const code = typeof cause?.code === 'string' ? cause.code : ''
    const path = typeof cause?.path === 'string' ? cause.path : ''
    if (code || path) return [code, path].filter(Boolean).join(' calling ')
  }
  return ''
}

/**
 * A system record drawn in place. api_error is the common one and it is an
 * error, so it reads as one rather than as a footnote.
 */
export function TurnNote({ note }: { note: CodeNote }) {
  const isError = note.subtype === 'api_error'
  const text = noteText(note)
  const duration = formatDuration(
    typeof note.record.durationMs === 'number' ? note.record.durationMs : null,
  )

  return (
    <div
      className={cn(
        'flex flex-wrap items-start gap-2 rounded-lg border px-3 py-2 text-xs',
        isError
          ? 'border-destructive/40 bg-destructive/5 text-destructive'
          : 'border-border bg-muted/40 text-muted-foreground',
      )}
    >
      {isError ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> : null}
      <span className="min-w-0 break-words">
        <span className="font-medium">
          {isError ? 'API error' : note.subtype || 'system record'}
        </span>
        {text ? <span className="ms-1">{text}</span> : null}
        {!text && isError ? (
          <span className="ms-1">
            The record carries no message. The turn was retried after it.
          </span>
        ) : null}
      </span>
      {duration ? <span className="ms-auto shrink-0 opacity-70">{duration}</span> : null}
    </div>
  )
}

/**
 * The compact boundary. Everything above it was summarised away, so the thread
 * really does have a gap here. Drawn across the column, not tucked into a turn.
 */
export function CompactDivider({ boundary }: { boundary: CompactBoundary }) {
  return (
    <section
      className="rounded-xl border-2 border-dashed border-amber-500/50 bg-amber-500/5 px-4 py-3"
      aria-label="Context compacted"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Scissors className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="text-sm font-semibold">Context compacted here</span>
        {boundary.trigger ? (
          <Badge variant="outline" className="text-[10px]">
            {boundary.trigger}
          </Badge>
        ) : null}
        {boundary.timestamp ? (
          <span className="text-xs text-muted-foreground">
            {formatDateTime(boundary.timestamp)}
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {boundary.preTokens !== null
          ? `${boundary.preTokens.toLocaleString()} tokens were held before this point. `
          : ''}
        Claude Code replaced the turns above with a summary and carried on. The parent chain breaks
        here in the file, which is the run itself, not a fault in the reading.
      </p>
    </section>
  )
}

/** Attachments of one turn, grouped by type. Frequent, and rarely the point. */
function Attachments({ notes }: { notes: CodeAttachmentNote[] }) {
  const groups = new Map<string, CodeAttachmentNote[]>()
  for (const note of notes) {
    const key = note.attachmentType || 'unknown'
    const group = groups.get(key)
    if (group) group.push(note)
    else groups.set(key, [note])
  }

  return (
    <div className="space-y-2">
      {[...groups].map(([type, group]) => (
        <Fold
          key={type}
          icon={<Paperclip className="size-3.5 shrink-0" />}
          title={
            <>
              <span className="text-muted-foreground">attachment</span> {type}
            </>
          }
          aside={group.length > 1 ? <span className="text-muted-foreground">{group.length}</span> : null}
          tone="border-border bg-muted/30"
        >
          {group.map((note) => (
            <JsonBlock key={note.uuid || note.line} value={note.record.attachment} />
          ))}
        </Fold>
      ))}
    </div>
  )
}

type Props = {
  turn: CodeTurn
  /** The project folder and the session id, for loading an overflowed result. */
  dir: string
  id: string
  /** Absolute path of the session file, for the copy control. */
  path?: string
  highlighted?: boolean
}

export function TurnCard({ turn, dir, id, path, highlighted }: Props) {
  const isUser = turn.role === 'user'
  const output = turn.usage?.output_tokens
  const duration = formatDuration(turn.durationMs)

  // A pasted image is base64 in the record. Where only the paste id survived,
  // the bytes are somewhere else on the machine, so say that rather than
  // drawing a broken image.
  const pasteIds = Array.isArray(turn.record.imagePasteIds)
    ? turn.record.imagePasteIds.filter((value): value is string => typeof value === 'string')
    : []
  const hasImageBytes = turn.blocks.some((block) => block.kind === 'image' && block.data)

  return (
    <article
      id={`message-${turn.uuid}`}
      className={cn(
        'group scroll-mt-20 rounded-xl border p-3 transition-colors md:p-4',
        isUser ? 'border-border/70 bg-muted/40' : 'bg-card',
        highlighted && 'ring-2 ring-primary/60',
      )}
    >
      <header className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant={isUser ? 'secondary' : 'outline'} className="font-mono text-[11px]">
          {isUser ? 'You' : 'Claude'}
        </Badge>
        {turn.timestamp ? (
          <span className="text-xs text-muted-foreground">{formatDateTime(turn.timestamp)}</span>
        ) : null}
        {turn.model ? (
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {shortModel(turn.model)}
          </span>
        ) : null}
        {duration ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Timer className="size-3" />
            {duration}
          </span>
        ) : null}
        {typeof output === 'number' && output > 0 ? (
          <span className="hidden text-xs text-muted-foreground/70 sm:inline">
            {output.toLocaleString()} out
          </span>
        ) : null}
        {turn.isMeta ? (
          <Badge variant="outline" className="text-[10px]">
            meta
          </Badge>
        ) : null}
        {turn.isSidechain ? (
          <Badge variant="outline" className="text-[10px]">
            subagent
          </Badge>
        ) : null}
        <span className="ms-auto text-xs text-muted-foreground/60">line {turn.line + 1}</span>
        {/* The reason this viewer exists: point an agent at one exact record.
            A session file is JSONL, so the reference names a line rather than
            a JSON Pointer, and codeReference builds that. */}
        {path ? (
          <CopyReference
            reference={turnReference(path, turn)}
            size="xs"
            label="Copy"
            json={() => turn.record}
            text={() => turnMarkdown(turn)}
          />
        ) : null}
      </header>

      <div className="space-y-3">
        {turn.blocks.map((block, at) => {
          switch (block.kind) {
            case 'text':
              return block.text.trim() ? <Markdown key={at}>{block.text}</Markdown> : null

            case 'thinking':
              // Current Claude Code keeps the signature and drops the text.
              // Measured over the 120 most recent sessions on this machine:
              // 13,965 of 14,000 thinking blocks hold an empty string, and the
              // 35 that do not came from older builds. So a fold here usually
              // opens on nothing. Say what happened instead of offering a
              // control that can never show anything.
              return block.thinking.trim() ? (
                <Fold
                  key={at}
                  icon={<Brain className="size-3.5 shrink-0" />}
                  title="Thinking"
                  tone="border-violet-500/25 bg-violet-500/5"
                >
                  <Markdown className="prose-p:text-muted-foreground">{block.thinking}</Markdown>
                </Fold>
              ) : (
                <p
                  key={at}
                  className="flex items-center gap-2 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-xs text-muted-foreground"
                >
                  <Brain className="size-3.5 shrink-0" />
                  Claude thought here. Claude Code saved only the signature, not the text.
                </p>
              )

            case 'image':
              return (
                <InlineImage
                  key={at}
                  mediaType={block.mediaType}
                  data={block.data}
                  url={block.url}
                />
              )

            case 'unknown':
              return (
                <Fold
                  key={at}
                  icon={<FileText className="size-3.5 shrink-0" />}
                  title={block.type || 'a block with no type'}
                  tone="border-border bg-muted/40"
                >
                  <JsonBlock value={block.raw} />
                </Fold>
              )

            default:
              return null
          }
        })}

        {pasteIds.length && !hasImageBytes ? (
          <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
            {formatCount(pasteIds.length, 'pasted image')} in this turn. The record names the paste
            only, so the bytes are not in the session file.
          </p>
        ) : null}

        {turn.blocks.length === 0 && !turn.toolCalls.length ? (
          <p className="text-sm text-muted-foreground italic">This turn carries no content.</p>
        ) : null}

        {turn.toolCalls.map((call) => (
          <ToolCallBlock key={call.id || `${call.line}:${call.name}`} call={call} dir={dir} id={id} />
        ))}

        {turn.errors.map((note) => (
          <TurnNote key={note.uuid || note.line} note={note} />
        ))}
      </div>

      {turn.attachments.length ? (
        <div className="mt-3">
          <Attachments notes={turn.attachments} />
        </div>
      ) : null}
    </article>
  )
}
