import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { cn } from '@/lib/utils'

type Props = { children: string; className?: string }

/**
 * Message and document text is markdown in the export. Highlighting is limited
 * to common languages so a long conversation stays quick to render.
 */
export const Markdown = memo(function Markdown({ children, className }: Props) {
  return (
    <div
      className={cn(
        'prose prose-sm prose-neutral dark:prose-invert max-w-none',
        'prose-pre:bg-muted prose-pre:text-foreground prose-pre:border prose-pre:border-border',
        'prose-code:before:content-none prose-code:after:content-none',
        'prose-headings:font-semibold prose-h1:text-lg prose-h2:text-base prose-h3:text-sm',
        'prose-p:leading-relaxed prose-li:leading-relaxed break-words',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
})

/** Text that is not markdown, kept as written. */
export function PlainText({ children, className }: Props) {
  return (
    <pre
      className={cn(
        'font-sans text-sm whitespace-pre-wrap break-words text-foreground/90',
        className,
      )}
    >
      {children}
    </pre>
  )
}
