import { useState } from 'react'
import { ArrowRight, FolderSearch, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { setExportRoot } from '@/lib/exportData'
import type { Manifest } from '@/lib/types'

type Props = {
  manifest: Manifest | null
  onConfigured: () => void
}

/**
 * Shown when no export folder is set. The server searched a few places first,
 * and lists them here, so the message says what was tried rather than only that
 * something is missing.
 */
export function SetupView({ manifest, onConfigured }: Props) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(candidate: string) {
    const wanted = candidate.trim()
    if (!wanted) return
    setBusy(true)
    setError(null)
    try {
      await setExportRoot(wanted)
      onConfigured()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 md:px-6 md:py-16">
      <FolderSearch className="mb-4 size-8 text-primary" />
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Where is your export?</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Give the folder that holds{' '}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
          {manifest?.marker ?? 'conversations.json'}
        </code>
        . That is the folder you unzipped the download into. The files stay where they are, and
        nothing in them is changed.
      </p>

      <form
        className="mt-6 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault()
          submit(value)
        }}
      >
        <Input
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="~/Downloads/claude-export"
          className="font-mono"
          spellCheck={false}
        />
        <Button type="submit" disabled={busy || !value.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}
          Use this folder
        </Button>
      </form>

      {error ? (
        <p className="mt-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {manifest?.tried?.length ? (
        <Card className="mt-8">
          <CardHeader>
            <CardTitle className="text-base">Places already tried</CardTitle>
            <CardDescription>
              None of these holds {manifest.marker}. Click one if you put the export there since the
              server started.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            {manifest.tried.map((folder) => (
              <button
                key={folder}
                onClick={() => submit(folder)}
                className="block w-full truncate rounded px-2 py-1 text-left font-mono text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {folder}
              </button>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Other ways to set it</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              npm start -- --export-dir /path/to/export
            </code>
          </p>
          <p>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              CLAUDE_EXPORT_DIR=/path/to/export npm run dev
            </code>
          </p>
          <p>
            With neither, the viewer looks in the current folder, in the folder above itself, and in
            an <code className="font-mono text-xs">export</code> or{' '}
            <code className="font-mono text-xs">data</code> folder beside it.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
