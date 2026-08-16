import { Brain, FolderOpen, MessagesSquare, ShieldCheck } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { formatBytes } from '@/lib/format'
import type { Manifest } from '@/lib/types'

type Props = {
  manifest: Manifest | null
  conversationCount: number
  projectCount: number
  memoryCount: number
  loginCount: number
  onGo: (section: 'conversations' | 'projects' | 'memories' | 'activity') => void
}

export function WelcomeView({
  manifest,
  conversationCount,
  projectCount,
  memoryCount,
  loginCount,
  onGo,
}: Props) {
  const tiles = [
    { key: 'conversations' as const, icon: MessagesSquare, label: 'Conversations', count: conversationCount },
    { key: 'projects' as const, icon: FolderOpen, label: 'Projects', count: projectCount },
    { key: 'memories' as const, icon: Brain, label: 'Memories', count: memoryCount },
    { key: 'activity' as const, icon: ShieldCheck, label: 'Sign ins', count: loginCount },
  ]

  const files = [
    ...Object.values(manifest?.files ?? {}).filter(Boolean),
    ...(manifest?.projects ?? []),
  ]

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-6 md:py-10">
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Your Claude export</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Read straight from the JSON files in{' '}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{manifest?.root}</code>.
        Nothing is copied or rewritten. Replace the files with a newer export and reload.
      </p>

      <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(({ key, icon: Icon, label, count }) => (
          <button key={key} onClick={() => onGo(key)} className="text-left">
            <Card className="h-full transition-colors hover:border-primary/40">
              <CardContent className="pt-0">
                <Icon className="mb-2 size-5 text-primary" />
                <p className="text-2xl font-semibold tabular-nums">{count.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">{label}</p>
              </CardContent>
            </Card>
          </button>
        ))}
      </div>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">How to use it</CardTitle>
          <CardDescription>Pick anything in the list to read it here.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Copy markdown</strong> puts the words themselves on
            the clipboard, ready to paste anywhere.
          </p>
          <p>
            The dropdown beside that button holds{' '}
            <strong className="text-foreground">Agent reference</strong>, a line that points an agent
            at the exact node:{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
              @file:{manifest?.files?.conversations?.path ?? 'conversations.json'} @
              /487/chat_messages/12
            </code>
            . The same menu gives a jq command and the raw JSON.
          </p>
          <p>
            The address bar holds a link to whatever you are reading, so you can bookmark it or send
            it. Press <kbd className="rounded border px-1 font-mono text-xs">/</kbd> to jump to the
            filter, the arrow keys to walk the list, and{' '}
            <kbd className="rounded border px-1 font-mono text-xs">Esc</kbd> to clear it.
          </p>
          <p>
            The <strong className="text-foreground">filter box</strong> matches titles and openers at
            once. The button under it reads every message in the file instead, which takes a few
            seconds.
          </p>
          <p>
            <strong className="text-foreground">Conversations are grouped by month.</strong> The
            export does not record which project a conversation belongs to, so no viewer can group
            them that way. A project page has a button that searches every message for the project
            name, which is the closest thing the data supports.
          </p>
        </CardContent>
      </Card>

      <Separator className="my-8" />

      <h2 className="mb-3 text-sm font-semibold tracking-tight">Files in this export</h2>
      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <tbody>
            {files.map((file) => (
              <tr key={file!.name} className="border-b last:border-b-0">
                <td className="px-3 py-2 font-mono text-xs">{file!.name}</td>
                <td className="px-3 py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {formatBytes(file!.size)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
