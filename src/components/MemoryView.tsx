import { Brain } from 'lucide-react'
import { Separator } from '@/components/ui/separator'
import { CopyReference } from '@/components/CopyReference'
import { Markdown } from '@/components/Markdown'
import { jqOf, pointerOf } from '@/lib/reference'

type Props = {
  path: string
  title: string
  subtitle?: string
  body: string
  /** Tokens of the JSON Pointer inside memories.json. */
  tokens: (string | number)[]
  label: string
}

export function MemoryView({ path, title, subtitle, body, tokens, label }: Props) {
  const pointer = pointerOf(...tokens)
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight md:text-2xl">
              <Brain className="size-5 text-primary" />
              {title}
            </h1>
            {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
          </div>
          <CopyReference
            reference={{ path, pointer, jq: jqOf(...tokens), label }}
            text={() => body}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{body.length.toLocaleString()} characters</span>
        </div>
      </header>

      <Separator className="mb-6" />

      <div className="rounded-xl border bg-card p-4 md:p-5">
        <Markdown>{body}</Markdown>
      </div>
    </div>
  )
}
