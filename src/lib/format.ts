const dateTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

const dateOnly = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
})

const monthOnly = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long' })

export function formatDateTime(value?: string | null): string {
  if (!value) return ''
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? String(value) : dateTime.format(parsed)
}

export function formatDate(value?: string | null): string {
  if (!value) return ''
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? String(value) : dateOnly.format(parsed)
}

export function monthKey(value?: string | null): string {
  if (!value) return 'unknown'
  const parsed = new Date(value)
  // Local months, so a row never lands under a heading its own date denies.
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 7)
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`
}

export function monthLabel(key: string): string {
  if (key === 'unknown') return 'Undated'
  const [year, month] = key.split('-').map(Number)
  if (!year || !month) return key
  // Built in local time. A UTC midnight would show the month before in any
  // timezone behind UTC.
  return monthOnly.format(new Date(year, month - 1, 1))
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || Number.isNaN(bytes)) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`
}
