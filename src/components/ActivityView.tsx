import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { CopyReference } from '@/components/CopyReference'
import { formatCount, formatDateTime } from '@/lib/format'
import { jqOf, pointerOf } from '@/lib/reference'
import type { ExportFileInfo, LoginEvent, User } from '@/lib/types'

type Props = {
  users: User[]
  usersFile: ExportFileInfo | null
  events: LoginEvent[]
  loginFile: ExportFileInfo | null
}

export function ActivityView({ users, usersFile, events, loginFile }: Props) {
  const sorted = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => b.event.timestamp.localeCompare(a.event.timestamp))

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 md:px-6 md:py-6">
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Account and activity</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatCount(users.length, 'account')} and {formatCount(events.length, 'sign in')} in this
          export.
        </p>
      </header>

      <Separator className="mb-6" />

      <section className="mb-8 space-y-3">
        {users.map((user, index) => (
          <div key={user.uuid} className="rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">{user.full_name}</p>
                <p className="text-sm text-muted-foreground">{user.email_address}</p>
                {user.verified_phone_number ? (
                  <p className="text-sm text-muted-foreground">{user.verified_phone_number}</p>
                ) : null}
                <p className="mt-2 font-mono text-xs text-muted-foreground">{user.uuid}</p>
              </div>
              {usersFile ? (
                <CopyReference
                  size="xs"
                  label="Copy"
                  reference={{
                    path: usersFile.path,
                    pointer: pointerOf(index),
                    jq: jqOf(index),
                    label: `account ${user.full_name ?? user.uuid}`,
                  }}
                  json={() => user}
                />
              ) : null}
            </div>
          </div>
        ))}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold tracking-tight">Sign in history</h2>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">When</th>
                <th className="px-3 py-2 text-left font-medium">Device</th>
                <th className="px-3 py-2 text-left font-medium">Method</th>
                <th className="px-3 py-2 text-left font-medium">Address</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {sorted.map(({ event, index }) => (
                <tr key={index} className="group border-t">
                  <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(event.timestamp)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="block">
                      {event.user_agent?.browser_family} {event.user_agent?.browser_version}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {event.user_agent?.device_family} · {event.user_agent?.os_family}{' '}
                      {event.user_agent?.os_version}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant="ghost">{event.method}</Badge>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                    {event.ip_address}
                    {event.location_info?.country ? (
                      <span className="ms-1">({event.location_info.country})</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {loginFile ? (
                      <span className="transition-opacity max-md:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                        <CopyReference
                          size="xs"
                          label="Copy"
                          reference={{
                            path: loginFile.path,
                            pointer: pointerOf('login_events', index),
                            jq: jqOf('login_events', index),
                            label: `sign in on ${event.timestamp}`,
                          }}
                          json={() => event}
                        />
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
