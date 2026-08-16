import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Download, Hash, Loader2, MessagesSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { CopyReference } from '@/components/CopyReference'
import { Markdown } from '@/components/Markdown'
import { MessageCard } from '@/components/MessageCard'
import { conversationFileName, conversationMarkdown } from '@/lib/conversationMarkdown'
import { formatCount, formatDateTime } from '@/lib/format'
import { jqOf, pointerOf, type Reference } from '@/lib/reference'
import type { ConversationReader } from '@/lib/exportData'
import type { Conversation, ConversationMeta } from '@/lib/types'

const PAGE = 30

type Props = {
  meta: ConversationMeta
  reader: ConversationReader
  path: string
  focusMessageUuid?: string
}

export function ConversationView({ meta, reader, path, focusMessageUuid }: Props) {
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [visible, setVisible] = useState(PAGE)
  const sentinel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    setConversation(null)
    setError(null)
    setVisible(PAGE)

    reader.read(meta).then(
      (loaded) => {
        if (cancelled) return
        setConversation(loaded)
        if (focusMessageUuid) {
          const at = loaded.chat_messages?.findIndex((m) => m.uuid === focusMessageUuid) ?? -1
          if (at >= 0) setVisible(Math.max(PAGE, at + 5))
        }
      },
      (loadError) => {
        if (!cancelled) setError(String(loadError))
      },
    )

    return () => {
      cancelled = true
    }
  }, [meta, reader, focusMessageUuid])

  // Scroll to the message a search result pointed at, once it is rendered.
  useEffect(() => {
    if (!conversation || !focusMessageUuid) return
    const target = document.getElementById(`message-${focusMessageUuid}`)
    target?.scrollIntoView({ block: 'center' })
  }, [conversation, focusMessageUuid, visible])

  const messages = conversation?.chat_messages ?? []

  useEffect(() => {
    const node = sentinel.current
    if (!node || visible >= messages.length) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible((count) => Math.min(count + PAGE, messages.length))
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible, messages.length])

  // Writes every message, not the page the list has rendered so far.
  function downloadMarkdown() {
    const blob = new Blob([conversationMarkdown(meta, messages)], {
      type: 'text/markdown;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = conversationFileName(meta)
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    // Revoked on the next turn. A revoke in the same tick as the click can
    // cancel the download before the browser has read the blob.
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const reference: Reference = {
    path,
    pointer: pointerOf(meta.index),
    jq: jqOf(meta.index),
    label: `conversation "${meta.name || 'Untitled'}"; uuid ${meta.uuid}; ${formatCount(
      meta.messageCount,
      'message',
    )}; started ${meta.created_at}`,
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-balance md:text-2xl">
            {meta.name || 'Untitled conversation'}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <CopyReference
              reference={reference}
              json={() => conversation}
              text={() => conversationMarkdown(meta, messages)}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={downloadMarkdown}
              disabled={!conversation}
              title={`Download the whole conversation as ${conversationFileName(meta)}`}
            >
              <Download />
              Download .md
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3.5" />
            {formatDateTime(meta.created_at)}
            {meta.updated_at !== meta.created_at && <> to {formatDateTime(meta.updated_at)}</>}
          </span>
          <span className="inline-flex items-center gap-1">
            <MessagesSquare className="size-3.5" />
            {formatCount(meta.messageCount, 'message')}
          </span>
          <span className="hidden items-center gap-1 font-mono sm:inline-flex">
            <Hash className="size-3.5" />
            {meta.uuid}
          </span>
        </div>

        {meta.summary ? (
          <div className="mt-4 rounded-lg border bg-muted/40 p-3">
            <Markdown className="prose-p:text-muted-foreground">{meta.summary}</Markdown>
          </div>
        ) : null}
      </header>

      <Separator className="mb-6" />

      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {!conversation && !error ? (
        <div className="space-y-4">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : null}

      <div className="space-y-4">
        {messages.slice(0, visible).map((message, messageIndex) => (
          <MessageCard
            key={message.uuid || messageIndex}
            message={message}
            messageIndex={messageIndex}
            conversationIndex={meta.index}
            conversationName={meta.name}
            path={path}
            highlighted={focusMessageUuid === message.uuid}
          />
        ))}
      </div>

      {visible < messages.length ? (
        <div ref={sentinel} className="flex flex-col items-center gap-3 py-8">
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
          <Button variant="outline" size="sm" onClick={() => setVisible(messages.length)}>
            Show all {messages.length} messages
          </Button>
        </div>
      ) : null}
    </div>
  )
}
