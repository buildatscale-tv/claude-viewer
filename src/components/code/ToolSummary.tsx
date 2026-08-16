// The bodies behind a tool row: the input as the tool received it, and the
// result as the model was handed it back.
//
// Every tool renders through here. A name with no case of its own falls
// through to the generic pair, so a tool released after this build, or one an
// MCP server invented, still renders rather than throwing.
//
// The shapes below were read out of the archive on this machine. A Bash result
// carries no numeric exit code anywhere: it carries stdout, stderr,
// interrupted, and sometimes returnCodeInterpretation, and a failing command
// puts "Exit code 1" at the head of the error text. So that is what is shown.

import {
  Bot,
  FileCode,
  FilePen,
  FilePlus,
  FileText,
  FolderSearch,
  Globe,
  ListChecks,
  Search,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  ClampedText,
  CodeFence,
  InlineImage,
  JsonBlock,
  Labelled,
  SidecarOutput,
} from '@/components/code/ToolOutput'
import {
  asRecord,
  byteLength,
  languageOf,
  list,
  num,
  str,
  strings,
} from '@/components/code/ToolText'
import type { CodeToolCall } from '@/lib/codeData'
import { formatBytes, formatCount } from '@/lib/format'
import { cn } from '@/lib/utils'

/** An icon per tool, so a long run of calls can be skimmed by shape. */
export function ToolIcon({ name }: { name: string }) {
  const style = 'size-3.5 shrink-0'
  switch (name) {
    case 'Bash':
    case 'BashOutput':
    case 'KillShell':
      return <Terminal className={style} />
    case 'Read':
    case 'NotebookEdit':
      return <FileText className={style} />
    case 'Edit':
    case 'MultiEdit':
      return <FilePen className={style} />
    case 'Write':
      return <FilePlus className={style} />
    case 'Grep':
      return <Search className={style} />
    case 'Glob':
      return <FolderSearch className={style} />
    case 'WebSearch':
    case 'WebFetch':
      return <Globe className={style} />
    case 'Agent':
    case 'Task':
      return <Bot className={style} />
    case 'TodoWrite':
      return <ListChecks className={style} />
    case 'Skill':
      return <Sparkles className={style} />
    default:
      return name.startsWith('mcp__') ? (
        <FileCode className={style} />
      ) : (
        <Wrench className={style} />
      )
  }
}

/** A checklist, drawn as one. A TodoWrite input is the list itself. */
function TodoList({ todos }: { todos: Record<string, unknown>[] }) {
  if (!todos.length) return <p className="text-xs text-muted-foreground italic">An empty list.</p>
  return (
    <ul className="space-y-1">
      {todos.map((todo, at) => {
        const status = str(todo, 'status')
        const done = status === 'completed'
        const active = status === 'in_progress'
        return (
          <li key={at} className="flex items-start gap-2 text-xs">
            <span
              aria-hidden
              className={cn(
                'mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-sm border text-[9px] leading-none',
                done &&
                  'border-emerald-500/60 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                active && 'border-amber-500/60 bg-amber-500/15',
              )}
            >
              {done ? '✓' : active ? '•' : ''}
            </span>
            <span
              className={cn('min-w-0 break-words', done && 'text-muted-foreground line-through')}
            >
              {str(todo, 'content') || str(todo, 'activeForm')}
              <span className="sr-only"> ({status || 'pending'})</span>
            </span>
            {active ? (
              <Badge variant="outline" className="ms-auto shrink-0 text-[10px]">
                in progress
              </Badge>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/** One side of an edit. The label is the field name Claude Code writes. */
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
    <div className="min-w-0">
      <p className={cn('mb-1 font-mono text-[11px] font-medium', tone)}>{label}</p>
      <CodeFence body={body} language={language} className="max-h-64" />
    </div>
  )
}

/** Before and after, the treatment ArtifactBlock gives an artifact update. */
function EditPair({
  before,
  after,
  language,
}: {
  before: string
  after: string
  language: string
}) {
  return (
    <div className="space-y-3">
      <Replacement
        label="old_string"
        body={before}
        language={language}
        tone="text-rose-600 dark:text-rose-400"
      />
      <Replacement
        label="new_string"
        body={after}
        language={language}
        tone="text-emerald-600 dark:text-emerald-400"
      />
    </div>
  )
}

/** A quiet line for a field that is one short fact. */
function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value) return null
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-mono text-[11px]">{label}</span>{' '}
      <span className="break-all">{value}</span>
    </p>
  )
}

/** The full input of a call, once the row is open. */
export function ToolInputBody({ name, input: rawInput }: { name: string; input: unknown }) {
  const input = asRecord(rawInput)
  const path = str(input, 'file_path')

  switch (name) {
    case 'Bash':
      return (
        <div className="space-y-2">
          <Fact label="what" value={str(input, 'description')} />
          <CodeFence body={str(input, 'command')} language="bash" />
          {input.run_in_background === true ? <Fact label="run_in_background" value="true" /> : null}
        </div>
      )

    case 'Read': {
      const offset = num(input, 'offset')
      const limit = num(input, 'limit')
      return (
        <div className="space-y-1">
          <Fact label="file_path" value={path} />
          <Fact
            label="lines"
            value={
              offset !== null || limit !== null
                ? `from ${offset ?? 1}${limit !== null ? ` for ${limit}` : ''}`
                : 'the whole file'
            }
          />
        </div>
      )
    }

    case 'Edit':
      return (
        <div className="space-y-2">
          <Fact label="file_path" value={path} />
          {input.replace_all === true ? <Fact label="replace_all" value="true" /> : null}
          <EditPair
            before={str(input, 'old_string')}
            after={str(input, 'new_string')}
            language={languageOf(path)}
          />
        </div>
      )

    case 'MultiEdit':
      return (
        <div className="space-y-3">
          <Fact label="file_path" value={path} />
          {list(input, 'edits')
            .map(asRecord)
            .map((edit, at) => (
              <EditPair
                key={at}
                before={str(edit, 'old_string')}
                after={str(edit, 'new_string')}
                language={languageOf(path)}
              />
            ))}
        </div>
      )

    case 'Write':
      return (
        <div className="space-y-2">
          <Fact label="file_path" value={path} />
          <Fact label="size" value={formatBytes(byteLength(str(input, 'content')))} />
          <ClampedText text={str(input, 'content')} />
        </div>
      )

    case 'Grep':
    case 'Glob':
      return (
        <div className="space-y-1">
          <Fact label="pattern" value={str(input, 'pattern')} />
          <Fact label="path" value={str(input, 'path')} />
          <Fact label="glob" value={str(input, 'glob')} />
          <Fact label="output_mode" value={str(input, 'output_mode')} />
        </div>
      )

    case 'WebSearch':
      return <Fact label="query" value={str(input, 'query')} />

    case 'WebFetch':
      return (
        <div className="space-y-2">
          <Fact label="url" value={str(input, 'url')} />
          <Labelled label="prompt">
            <ClampedText text={str(input, 'prompt')} mono={false} />
          </Labelled>
        </div>
      )

    case 'Agent':
    case 'Task':
      return (
        <div className="space-y-2">
          <Fact label="subagent_type" value={str(input, 'subagent_type')} />
          <Fact label="description" value={str(input, 'description')} />
          <Labelled label="prompt">
            <ClampedText text={str(input, 'prompt')} mono={false} />
          </Labelled>
        </div>
      )

    case 'TodoWrite':
      return <TodoList todos={list(input, 'todos').map(asRecord)} />

    case 'Skill':
      return (
        <div className="space-y-1">
          <Fact label="skill" value={str(input, 'skill') || str(input, 'command')} />
          <Fact label="args" value={str(input, 'args')} />
        </div>
      )

    default:
      return <JsonBlock value={rawInput} />
  }
}

/** Titles and urls of a WebSearch result, when the result holds that shape. */
function searchLinks(structured: Record<string, unknown>): { title: string; url: string }[] {
  const found: { title: string; url: string }[] = []
  for (const group of list(structured, 'results')) {
    for (const part of list(asRecord(group), 'content')) {
      const link = asRecord(part)
      if (str(link, 'url')) found.push({ title: str(link, 'title'), url: str(link, 'url') })
    }
  }
  return found
}

/**
 * The result of a call. `text` is what the model was handed back, `structured`
 * is the `toolUseResult` field of the record that delivered it, which still
 * holds the fields the text was flattened out of.
 */
export function ToolResultBody({
  name,
  call,
  dir,
  id,
}: {
  name: string
  call: CodeToolCall
  dir: string
  id: string
}) {
  const result = call.result
  if (!result) {
    return (
      <p className="text-xs text-muted-foreground italic">
        No result for this call in the session file. That is normal at the tail of a session that is
        still running, and it also happens when a run was interrupted.
      </p>
    )
  }

  const structured = asRecord(result.structured)
  // A failing Bash puts the exit code at the head of the error text. No field
  // in the archive carries it, so this is the only place it can be read from.
  const exit = /^Exit code (\d+)/.exec(result.text)

  return (
    <div className="min-w-0 space-y-3">
      {result.isError ? (
        <p className="text-xs font-medium text-destructive">
          The tool reported an error{exit ? `, exit code ${exit[1]}` : ''}.
        </p>
      ) : null}

      <ResultBody name={name} result={result} structured={structured} />

      {result.blocks.map((block, at) =>
        block.kind === 'image' ? (
          <InlineImage key={at} mediaType={block.mediaType} data={block.data} url={block.url} />
        ) : null,
      )}

      {result.persisted ? <SidecarOutput dir={dir} id={id} persisted={result.persisted} /> : null}
    </div>
  )
}

function ResultBody({
  name,
  result,
  structured,
}: {
  name: string
  result: NonNullable<CodeToolCall['result']>
  structured: Record<string, unknown>
}) {
  switch (name) {
    case 'Bash': {
      const stdout = str(structured, 'stdout')
      const stderr = str(structured, 'stderr')
      if (!stdout && !stderr) {
        return result.text ? (
          <ClampedText text={result.text} />
        ) : (
          <p className="text-xs text-muted-foreground italic">The command wrote no output.</p>
        )
      }
      return (
        <div className="space-y-3">
          <Fact label="result" value={str(structured, 'returnCodeInterpretation')} />
          {stdout ? (
            <Labelled label="stdout">
              <ClampedText text={stdout} />
            </Labelled>
          ) : null}
          {stderr ? (
            <Labelled label="stderr" tone="text-rose-600 dark:text-rose-400">
              <ClampedText text={stderr} />
            </Labelled>
          ) : null}
          {structured.interrupted === true ? <Fact label="interrupted" value="true" /> : null}
        </div>
      )
    }

    case 'Read': {
      const file = asRecord(structured.file)
      const lines = num(file, 'numLines')
      return (
        <div className="space-y-2">
          <Fact label="read" value={lines !== null ? formatCount(lines, 'line') : ''} />
          <ClampedText text={result.text || str(file, 'content')} />
        </div>
      )
    }

    case 'Grep': {
      const files = num(structured, 'numFiles')
      const lines = num(structured, 'numLines')
      const filenames = strings(structured, 'filenames')
      return (
        <div className="space-y-2">
          <Fact
            label="matches"
            value={[
              lines !== null ? formatCount(lines, 'line') : '',
              files ? `in ${formatCount(files, 'file')}` : '',
            ]
              .filter(Boolean)
              .join(' ')}
          />
          <ClampedText text={str(structured, 'content') || result.text || filenames.join('\n')} />
        </div>
      )
    }

    case 'Glob': {
      const filenames = strings(structured, 'filenames')
      return (
        <div className="space-y-2">
          <Fact
            label="matches"
            value={`${formatCount(num(structured, 'numFiles') ?? filenames.length, 'file')}${
              structured.truncated === true ? ', and the tool cut the list' : ''
            }`}
          />
          <ClampedText text={filenames.join('\n') || result.text} />
        </div>
      )
    }

    case 'WebSearch': {
      const links = searchLinks(structured)
      if (!links.length) return <ClampedText text={result.text} mono={false} />
      return (
        <ul className="space-y-1">
          {links.map((link, at) => (
            <li key={at} className="min-w-0 text-xs">
              <a
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="break-words text-primary underline-offset-4 hover:underline"
              >
                {link.title || link.url}
              </a>
              <span className="block truncate font-mono text-[11px] text-muted-foreground">
                {link.url}
              </span>
            </li>
          ))}
        </ul>
      )
    }

    case 'WebFetch': {
      const code = num(structured, 'code')
      const bytes = num(structured, 'bytes')
      return (
        <div className="space-y-2">
          <Fact
            label="http"
            value={
              code !== null
                ? `${code} ${str(structured, 'codeText')}${
                    bytes !== null ? `, ${formatBytes(bytes)} fetched` : ''
                  }`
                : ''
            }
          />
          <ClampedText text={str(structured, 'result') || result.text} mono={false} />
        </div>
      )
    }

    case 'Agent':
    case 'Task': {
      const tokens = num(structured, 'totalTokens')
      return (
        <div className="space-y-2">
          <Fact
            label="status"
            value={[
              str(structured, 'status') || 'unknown',
              str(structured, 'agentId') ? `agent ${str(structured, 'agentId')}` : '',
              tokens !== null ? `${tokens.toLocaleString()} tokens` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          <ClampedText text={result.text} mono={false} />
        </div>
      )
    }

    case 'TodoWrite': {
      const todos = list(structured, 'newTodos').map(asRecord)
      return todos.length ? (
        <TodoList todos={todos} />
      ) : (
        <p className="text-xs text-muted-foreground">{result.text}</p>
      )
    }

    case 'Skill': {
      const allowed = strings(structured, 'allowedTools')
      return (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{result.text}</p>
          <Fact label="allowed tools" value={allowed.join(', ')} />
        </div>
      )
    }

    default:
      if (result.text) return <ClampedText text={result.text} />
      if (result.structured) return <JsonBlock value={result.structured} />
      return <p className="text-xs text-muted-foreground italic">The result carried no text.</p>
  }
}
