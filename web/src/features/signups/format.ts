import { formatDate } from '../../lib/format'

/** `2026-11-30 01:03` — a request's and a notification's date and time (spec §4.1). */
export function formatDateTime(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds)) return '—'
  const d = new Date(unixSeconds * 1000)
  const pad = (n: number): string => n.toString().padStart(2, '0')
  return `${formatDate(unixSeconds)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
