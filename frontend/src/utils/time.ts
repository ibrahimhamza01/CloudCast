const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatUtcClock(iso: string): string {
  return `${timeFormat.format(new Date(iso))} UTC`
}

export function formatUtc(iso: string, withTime = false): string {
  const date = new Date(iso)
  const day = dateFormat.format(date)
  if (!withTime) return `${day} UTC`
  return `${day}, ${timeFormat.format(date)} UTC`
}

export function formatSpan(start: string, end: string): string {
  return `${formatUtc(start, true)} – ${formatUtc(end, true)}`
}

export function dateInputValue(iso: string): string {
  return iso.slice(0, 10)
}

/**
 * Plotly draws date axes in the viewer timezone. Shift each instant so the
 * displayed clock matches UTC. Hover text still uses the original timestamp.
 */
export function toPlotDate(iso: string): string {
  const instant = new Date(iso)
  const shifted = new Date(instant.getTime() + instant.getTimezoneOffset() * 60_000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())} ${pad(shifted.getHours())}:${pad(shifted.getMinutes())}`
}

export function errorConventionLabel(value: string): string {
  if (value === 'actual_minus_prediction') return 'Error is actual minus prediction.'
  return value
}
