import { FolderCode, History, HardDrive, MessagesSquare } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBytes, formatCount, formatDateTime } from '@/lib/format'
import type { Catalog, CodeManifest, CodeSession } from '@/lib/codeTypes'
import { hashOf, type Section } from '@/lib/view'

type Props = {
  catalog: Catalog | null
  root: string
  platform: string
  /** How the folder was chosen. Only 'default' means it was worked out. */
  source?: CodeManifest['source']
  onGo: (section: Section) => void
}

/** The platform as a person names it. process.platform is the raw value. */
function platformName(platform: string): string {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'
  return platform || 'this machine'
}

/**
 * How the folder was chosen, in a few words. Four of the five sources are a
 * deliberate choice by the person running this, so claiming it was found by
 * looking in the usual place would be plainly untrue on any of them.
 */
function foundBy(source: Props['source'], platform: string): string {
  switch (source) {
    case 'flag':
      return 'set by the --claude-dir flag'
    case 'environment':
      return 'set by CLAUDE_CONFIG_DIR'
    case 'saved':
      return 'the folder you chose on the setup screen'
    case 'default':
      return `found by looking where ${platformName(platform)} keeps them`
    default:
      return `where ${platformName(platform)} keeps them`
  }
}

function whenOf(session: CodeSession): string {
  if (session.last) return session.last
  return session.mtime ? new Date(session.mtime).toISOString() : ''
}

/** How many folders to name before the list turns into a count. */
const FOLDER_ROWS = 8

/**
 * The Claude Code overview. Mirrors the export welcome screen: what is here,
 * where it was read from, and a way into each list.
 */
export function CodeWelcomeView({ catalog, root, platform, source, onGo }: Props) {
  const projects = catalog?.projects ?? []
  // A folder with no session file at its top level is real and uninteresting,
  // so it is counted and not listed. The server keeps it in the catalog.
  const withSessions = projects.filter((project) => project.sessionCount > 0)
  const empty = projects.length - withSessions.length

  let sessionCount = 0
  let bytes = 0
  let newest: { dir: string; session: CodeSession; when: string } | null = null
  for (const project of withSessions) {
    sessionCount += project.sessionCount
    bytes += project.bytes
    for (const session of project.sessions) {
      const when = whenOf(session)
      if (!newest || when > newest.when) newest = { dir: project.dir, session, when }
    }
  }

  const busiest = [...withSessions].sort((a, b) => b.bytes - a.bytes).slice(0, FOLDER_ROWS)

  const tiles = [
    {
      key: 'code-sessions' as const,
      icon: MessagesSquare,
      label: 'Sessions',
      value: sessionCount.toLocaleString(),
    },
    {
      key: 'code-projects' as const,
      icon: FolderCode,
      label: 'Folders',
      value: withSessions.length.toLocaleString(),
    },
    {
      key: 'code-prompts' as const,
      icon: History,
      label: 'Prompt history',
      value: catalog?.hasHistory ? formatBytes(catalog.historySize) : 'none',
    },
  ]

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-6 md:py-10">
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Your Claude Code work</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Read straight from the session files in{' '}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
          {root || 'a folder that is not set'}
        </code>
        , {foundBy(source, platform)}. Nothing is copied, rewritten, or deleted. Claude Code keeps
        writing while you read.{' '}
        <a href={hashOf({ kind: 'code-setup' })} className="underline underline-offset-4">
          Point at another folder
        </a>
        .
      </p>

      {catalog ? (
        <>
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tiles.map(({ key, icon: Icon, label, value }) => (
              <button key={key} onClick={() => onGo(key)} className="text-left">
                <Card className="h-full transition-colors hover:border-primary/40">
                  <CardContent className="pt-0">
                    <Icon className="mb-2 size-5 text-primary" />
                    <p className="text-2xl font-semibold tabular-nums">{value}</p>
                    <p className="text-xs text-muted-foreground">{label}</p>
                  </CardContent>
                </Card>
              </button>
            ))}
            <Card className="h-full">
              <CardContent className="pt-0">
                <HardDrive className="mb-2 size-5 text-muted-foreground" />
                <p className="text-2xl font-semibold tabular-nums">{formatBytes(bytes)}</p>
                <p className="text-xs text-muted-foreground">On disk</p>
              </CardContent>
            </Card>
          </div>

          {newest ? (
            <p className="mt-4 text-sm text-muted-foreground">
              The newest session is{' '}
              <a
                href={hashOf({ kind: 'code-session', dir: newest.dir, id: newest.session.id })}
                className="font-medium text-foreground underline underline-offset-4"
              >
                {newest.session.title || 'Untitled session'}
              </a>
              , last written {formatDateTime(newest.when)}.
            </p>
          ) : null}
        </>
      ) : (
        <div className="mt-8 space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-5 w-64" />
        </div>
      )}

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">How to use it</CardTitle>
          <CardDescription>Pick a session in the list to read it here.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Sessions are grouped by month</strong> across every
            folder, so the newest work is at the top whichever project it happened in. The filter
            box matches the title, the path, and the start of the session id.
          </p>
          <p>
            <strong className="text-foreground">A folder name is not a path.</strong> Claude Code
            turns a slash, a dot, and a real dash all into the same character, so{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
              -Users-you--config
            </code>{' '}
            cannot be turned back. The path shown on a folder page is read from a record inside a
            session instead.
          </p>
          <p>
            <strong className="text-foreground">Search runs on the server</strong> and streams
            results back, because the archive is far too large to send to a browser. Results appear
            while the scan is still going.
          </p>
          <p>
            <strong className="text-foreground">The prompt history holds no session id</strong>, so
            a row there cannot link to the session it came from. Choosing one searches the sessions
            for its words instead.
          </p>
          <p>
            The address bar holds a link to whatever you are reading. Press{' '}
            <kbd className="rounded border px-1 font-mono text-xs">/</kbd> to jump to the filter,
            the arrow keys to walk the list, and{' '}
            <kbd className="rounded border px-1 font-mono text-xs">Esc</kbd> to clear it.
          </p>
        </CardContent>
      </Card>

      {busiest.length ? (
        <>
          <Separator className="my-8" />
          <h2 className="mb-3 text-sm font-semibold tracking-tight">Largest folders</h2>
          <div className="overflow-hidden rounded-xl border">
            {/* Fixed layout, so the path column takes whatever the two number
                columns leave rather than pushing them off a narrow screen. */}
            <table className="w-full table-fixed text-sm">
              <tbody>
                {busiest.map((project) => (
                  <tr key={project.dir} className="border-b last:border-b-0">
                    <td className="px-3 py-2">
                      <a
                        href={hashOf({ kind: 'code-project', dir: project.dir })}
                        className="block truncate font-mono text-xs hover:underline"
                        title={project.cwd || project.dir}
                      >
                        {project.cwd || project.dir}
                      </a>
                    </td>
                    <td className="hidden w-28 px-3 py-2 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums sm:table-cell">
                      {formatCount(project.sessionCount, 'session')}
                    </td>
                    <td className="w-20 px-3 py-2 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatBytes(project.bytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {withSessions.length > busiest.length
              ? `${formatCount(withSessions.length - busiest.length, 'more folder')} in the Folders list. `
              : ''}
            {empty
              ? `Not listed: ${formatCount(empty, 'folder')} with no session file at the top level.`
              : ''}
          </p>
        </>
      ) : null}
    </div>
  )
}
