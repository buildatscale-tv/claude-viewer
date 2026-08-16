import { useState } from 'react'
import { Brain, ChevronRight, FileText, Mic, Paperclip, Wrench } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ArtifactBody } from '@/components/ArtifactBlock'
import { CopyReference } from '@/components/CopyReference'
import { Markdown, PlainText } from '@/components/Markdown'
import { formatBytes, formatDateTime } from '@/lib/format'
import { HIDDEN_BLOCKS, blockToText, messageToText } from '@/lib/messageText'
import { jqOf, pointerOf, type Reference } from '@/lib/reference'
import type { ChatMessage, ContentBlock } from '@/lib/types'
import { cn } from '@/lib/utils'

function Foldable({
  icon,
  title,
  tone,
  children,
  defaultOpen = false,
}: {
  icon: React.ReactNode
  title: React.ReactNode
  tone: string
  children: React.ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn('rounded-lg border', tone)}>
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium">
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        {icon}
        <span className="truncate">{title}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="border-t px-3 py-2">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function ToolResultBody({ content }: { content: unknown }) {
  if (Array.isArray(content)) {
    const texts = content
      .map((part) => (typeof part === 'object' && part && 'text' in part ? String(part.text) : ''))
      .filter(Boolean)
    if (texts.length) return <PlainText className="max-h-96 overflow-auto">{texts.join('\n\n')}</PlainText>
  }
  if (typeof content === 'string') return <PlainText>{content}</PlainText>
  return (
    <PlainText className="max-h-96 overflow-auto text-xs">
      {JSON.stringify(content, null, 2)}
    </PlainText>
  )
}

function ToolUseBlock({ block }: { block: ContentBlock }) {
  const input = block.input as Record<string, unknown> | undefined
  const artifactTitle = typeof input?.title === 'string' ? input.title : null
  const artifactContent = typeof input?.content === 'string' ? input.content : null
  const command = typeof input?.command === 'string' ? input.command : null
  // Only the artifacts tool gets the richer body. Another tool names its input
  // fields for its own reasons, so the same guesses would misread it.
  const isArtifact = block.name === 'artifacts'

  return (
    <Foldable
      icon={<Wrench className="size-3.5" />}
      title={
        <>
          <span className="text-muted-foreground">tool</span> {block.name ?? 'unknown'}
          {artifactTitle ? <span className="text-muted-foreground"> · {artifactTitle}</span> : null}
          {command ? <span className="text-muted-foreground"> · {command}</span> : null}
        </>
      }
      tone="border-amber-500/25 bg-amber-500/5"
    >
      {isArtifact ? (
        <ArtifactBody input={block.input} />
      ) : artifactContent ? (
        <PlainText className="max-h-[32rem] overflow-auto font-mono text-xs">
          {artifactContent}
        </PlainText>
      ) : (
        <PlainText className="max-h-96 overflow-auto font-mono text-xs">
          {JSON.stringify(block.input ?? {}, null, 2)}
        </PlainText>
      )}
    </Foldable>
  )
}

function Block({ block }: { block: ContentBlock }) {
  switch (block.type) {
    case 'text':
      return block.text ? <Markdown>{block.text}</Markdown> : null

    case 'thinking':
      return (
        <Foldable
          icon={<Brain className="size-3.5" />}
          title={block.summaries?.[0]?.summary ?? 'Thinking'}
          tone="border-violet-500/25 bg-violet-500/5"
        >
          <Markdown className="prose-p:text-muted-foreground">{block.thinking ?? ''}</Markdown>
        </Foldable>
      )

    case 'tool_use':
      return <ToolUseBlock block={block} />

    case 'tool_result':
      return (
        <Foldable
          icon={<Wrench className="size-3.5" />}
          title={
            <>
              <span className="text-muted-foreground">result</span> {block.name ?? ''}
              {block.is_error ? <span className="text-destructive"> · error</span> : null}
            </>
          }
          tone="border-sky-500/25 bg-sky-500/5"
        >
          <ToolResultBody content={block.content} />
        </Foldable>
      )

    case 'voice_note':
      return (
        <div className="rounded-lg border border-teal-500/25 bg-teal-500/5 px-3 py-2">
          <div className="mb-1 flex items-center gap-2 text-xs font-medium">
            <Mic className="size-3.5" />
            {block.title ?? 'Voice note'}
          </div>
          <PlainText>{block.text ?? ''}</PlainText>
        </div>
      )

    default:
      return (
        <Foldable
          icon={<FileText className="size-3.5" />}
          title={block.type}
          tone="border-border bg-muted/40"
        >
          <PlainText className="max-h-96 overflow-auto text-xs">
            {JSON.stringify(block, null, 2)}
          </PlainText>
        </Foldable>
      )
  }
}

type Props = {
  message: ChatMessage
  messageIndex: number
  conversationIndex: number
  conversationName: string
  path: string
  highlighted?: boolean
}

export function MessageCard({
  message,
  messageIndex,
  conversationIndex,
  conversationName,
  path,
  highlighted,
}: Props) {
  const isHuman = message.sender === 'human'
  const blocks = (message.content ?? []).filter((block) => !HIDDEN_BLOCKS.has(block.type))
  const hasRenderableBlock = blocks.some((block) => blockToText(block) || block.type !== 'text')

  const reference: Reference = {
    path,
    pointer: pointerOf(conversationIndex, 'chat_messages', messageIndex),
    jq: jqOf(conversationIndex, 'chat_messages', messageIndex),
    label: `${message.sender} message ${messageIndex + 1} of conversation "${
      conversationName || 'Untitled'
    }"; message uuid ${message.uuid}`,
  }

  return (
    <article
      id={`message-${message.uuid}`}
      className={cn(
        'group scroll-mt-20 rounded-xl border p-3 transition-colors md:p-4',
        isHuman ? 'border-border/70 bg-muted/40' : 'bg-card',
        highlighted && 'ring-2 ring-primary/60',
      )}
    >
      <header className="mb-3 flex items-center gap-2">
        <Badge variant={isHuman ? 'secondary' : 'outline'} className="font-mono text-[11px]">
          {isHuman ? 'You' : 'Claude'}
        </Badge>
        <span className="text-xs text-muted-foreground">{formatDateTime(message.created_at)}</span>
        <span className="text-xs text-muted-foreground/60">#{messageIndex + 1}</span>
        <div className="ms-auto transition-opacity max-md:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
          <CopyReference
            reference={reference}
            size="xs"
            label="Copy"
            json={() => message}
            text={() => messageToText(message)}
          />
        </div>
      </header>

      <div className="space-y-3">
        {hasRenderableBlock ? (
          blocks.map((block, blockIndex) => <Block key={blockIndex} block={block} />)
        ) : message.text ? (
          <Markdown>{message.text}</Markdown>
        ) : message.attachments?.length || message.files?.length ? null : (
          // The export does hold messages with no text and no blocks at all.
          <p className="text-sm text-muted-foreground italic">
            This message is empty in the export.
          </p>
        )}
      </div>

      {message.attachments?.length ? (
        <div className="mt-3 space-y-2">
          {message.attachments.map((attachment, attachmentIndex) => (
            <Foldable
              key={attachmentIndex}
              icon={<Paperclip className="size-3.5" />}
              title={
                <>
                  {attachment.file_name ?? 'attachment'}
                  <span className="text-muted-foreground"> · {formatBytes(attachment.file_size)}</span>
                </>
              }
              tone="border-border bg-muted/40"
            >
              <PlainText className="max-h-96 overflow-auto text-xs">
                {attachment.extracted_content ?? '(no extracted content in the export)'}
              </PlainText>
            </Foldable>
          ))}
        </div>
      ) : null}

      {message.files?.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {message.files.map((file, fileIndex) => (
            <Badge key={fileIndex} variant="outline" className="gap-1 font-normal">
              <Paperclip className="size-3" />
              {file.file_name ?? file.file_uuid}
            </Badge>
          ))}
        </div>
      ) : null}
    </article>
  )
}
