import { useState } from 'react'
import { ArrowRight, FolderSearch, Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { setClaudeRoot } from '@/lib/codeData'
import type { Manifest } from '@/lib/types'

type Props = {
  manifest: Manifest | null
  /** Reruns the load against the folder that was just set. */
  onConfigured: () => void
}

/** The platform as a person names it. process.platform is the raw value. */
function platformName(platform: string): string {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'
  return platform || 'this machine'
}

/** How the folder is written on that platform, for the sentence about it. */
function defaultForm(platform: string): string {
  return platform === 'win32' ? '%USERPROFILE%\\.claude' : '~/.claude'
}

const SOURCE_WORDING: Record<string, string> = {
  flag: 'the --claude-dir flag',
  environment: 'the CLAUDE_CONFIG_DIR environment variable',
  saved: 'the folder saved from this screen',
  default: 'the platform default',
}

/**
 * Points the viewer at a .claude folder. The server looks in one place per
 * platform and finds it by itself most of the time, so the screen leads with
 * what it tried rather than with the field, and the field is for the case where
 * the folder is somewhere else.
 */
export function CodeSetupView({ manifest, onConfigured }: Props) {
  const code = manifest?.codeSessions
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const platform = code?.platform ?? ''
  const tried = code?.tried ?? []
  const configured = code?.configured === true
  const chosen = SOURCE_WORDING[code?.source ?? '']

  async function submit(candidate: string) {
    const wanted = candidate.trim()
    if (!wanted) return
    setBusy(true)
    setError(null)
    try {
      await setClaudeRoot(wanted)
      onConfigured()
    } catch (failure) {
      // Inline, in the pattern the rest of the app uses. No dialog.
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 md:px-6 md:py-16">
      <FolderSearch className="mb-4 size-8 text-primary" />
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
        Where are your Claude Code sessions?
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Give the folder that holds a{' '}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">projects</code> folder.
        This server runs on {platformName(platform)}
        {platform ? (
          <>
            {' '}
            (<code className="font-mono text-xs">{platform}</code>)
          </>
        ) : null}
        , where Claude Code keeps that folder at{' '}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
          {defaultForm(platform)}
        </code>
        . The files stay where they are and nothing in them is changed.
      </p>

      {configured ? (
        <p className="mt-3 rounded-lg border bg-card p-3 text-sm text-muted-foreground">
          Reading{' '}
          <code className="font-mono text-xs break-all text-foreground">{code?.root}</code> now,
          chosen from {chosen ?? 'the folder set here'}. It holds{' '}
          {code?.sessionCount.toLocaleString()} sessions in {code?.projectCount.toLocaleString()}{' '}
          folders. Give another path below to read a different one.
        </p>
      ) : null}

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
          placeholder={defaultForm(platform)}
          className="font-mono"
          spellCheck={false}
        />
        <Button type="submit" disabled={busy || !value.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}
          Use this folder
        </Button>
      </form>

      <p className="mt-2 text-xs text-muted-foreground">
        A leading <code className="font-mono">~</code>, surrounding quotes, and a backslash before a
        space are all accepted, so a path dragged in from a terminal works as it is.
      </p>

      {error ? (
        <p className="mt-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}. A Claude Code folder holds a{' '}
          <code className="font-mono text-xs">projects</code> directory beside{' '}
          <code className="font-mono text-xs">history.jsonl</code>. Point at the folder itself, not
          at <code className="font-mono text-xs">projects</code> inside it.
        </p>
      ) : null}

      {tried.length ? (
        <Card className="mt-8">
          <CardHeader>
            <CardTitle className="text-base">Places already tried</CardTitle>
            <CardDescription>
              {configured
                ? 'Where the search stopped. Click one to read it again.'
                : 'None of these holds a projects folder. Click one if you moved the sessions there since the server started.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            {tried.map((folder) => (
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
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
              npm start -- --claude-dir {defaultForm(platform)}
            </code>
          </p>
          <p>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
              CLAUDE_CONFIG_DIR={defaultForm(platform)} npm run dev
            </code>
          </p>
          <p>
            A flag beats the environment variable, which beats the folder saved here, which beats
            the platform default.
          </p>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" />
            What is served from it
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            Only the session files under{' '}
            <code className="font-mono text-xs">projects/</code>, their overflowed tool output, and{' '}
            <code className="font-mono text-xs">history.jsonl</code>.
          </p>
          <p>
            Everything else is refused, including{' '}
            <code className="font-mono text-xs">settings.json</code> and{' '}
            <code className="font-mono text-xs">.credentials.json</code>. That matters here, because
            the same folder holds tokens. The server has no authentication, so keep it on this
            machine or on a private network.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
