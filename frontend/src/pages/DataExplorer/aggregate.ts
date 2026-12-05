import type { WorkloadRecord, WorkloadVariable } from '../../types/api.ts'
import type { DayInfo } from './periods.ts'

const MINUTE = 60_000

export type HourCell = {
  day: DayInfo
  hour: number
  count: number
  sum: number
  mean: number | null
}

export type HourGrid = {
  days: DayInfo[]
  rows: HourCell[][]
}

/** Day by UTC-hour grid of complete one-minute observations. */
export function hourlyGrid(records: WorkloadRecord[], days: DayInfo[], variable: WorkloadVariable): HourGrid {
  const rows = days.map((day) => Array.from({ length: 24 }, (_, hour) => ({ day, hour, count: 0, sum: 0, mean: null as number | null })))
  const byDate = new Map(days.map((day, index) => [day.date, index]))
  for (const record of records) {
    const row = byDate.get(record.minute.slice(0, 10))
    if (row === undefined) continue
    const cell = rows[row][Number(record.minute.slice(11, 13))]
    cell.count += 1
    cell.sum += record[variable]
  }
  for (const row of rows) {
    for (const cell of row) cell.mean = cell.count > 0 ? cell.sum / cell.count : null
  }
  return { days, rows }
}

export type ProfilePoint = { minuteOfDay: number; value: number; count: number }

/** Minute-of-day profile for one day; resolution > 1 averages consecutive minutes. */
export function dayProfile(
  records: WorkloadRecord[],
  day: DayInfo,
  variable: WorkloadVariable,
  resolution: number,
): ProfilePoint[] {
  const start = Date.parse(day.start)
  const buckets = new Map<number, { sum: number; count: number }>()
  for (const record of records) {
    if (record.minute < day.start || record.minute > day.end) continue
    const minuteOfDay = Math.round((Date.parse(record.minute) - start) / MINUTE)
    const key = Math.floor(minuteOfDay / resolution) * resolution
    const bucket = buckets.get(key) ?? { sum: 0, count: 0 }
    bucket.sum += record[variable]
    bucket.count += 1
    buckets.set(key, bucket)
  }
  return [...buckets.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([minuteOfDay, bucket]) => ({ minuteOfDay, value: bucket.sum / bucket.count, count: bucket.count }))
}

export function clockLabel(minuteOfDay: number): string {
  const hours = Math.floor(minuteOfDay / 60)
  const minutes = minuteOfDay % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

export type GridReading = {
  busiest: HourCell
  quietest: HourCell
  dayMeans: Array<{ day: DayInfo; mean: number }>
  hourMeans: Array<{ hour: number; mean: number }>
}

/** Extremes of a complete grid; null when any cell is empty. */
export function readGrid(grid: HourGrid): GridReading | null {
  const cells = grid.rows.flat()
  if (cells.length === 0 || cells.some((cell) => cell.mean === null)) return null
  let busiest = cells[0]
  let quietest = cells[0]
  for (const cell of cells) {
    if ((cell.mean as number) > (busiest.mean as number)) busiest = cell
    if ((cell.mean as number) < (quietest.mean as number)) quietest = cell
  }
  const dayMeans = grid.rows.map((row) => {
    const sum = row.reduce((total, cell) => total + cell.sum, 0)
    const count = row.reduce((total, cell) => total + cell.count, 0)
    return { day: row[0].day, mean: sum / count }
  })
  const hourMeans = Array.from({ length: 24 }, (_, hour) => {
    const sum = grid.rows.reduce((total, row) => total + row[hour].sum, 0)
    const count = grid.rows.reduce((total, row) => total + row[hour].count, 0)
    return { hour, mean: sum / count }
  })
  return { busiest, quietest, dayMeans, hourMeans }
}

export type SortKey = 'minute' | WorkloadVariable
export type SortDirection = 'ascending' | 'descending'

export function sortRecords(rows: WorkloadRecord[], key: SortKey, direction: SortDirection): WorkloadRecord[] {
  const sign = direction === 'ascending' ? 1 : -1
  return [...rows].sort((left, right) => {
    if (key === 'minute') return left.minute < right.minute ? -sign : left.minute > right.minute ? sign : 0
    const delta = left[key] - right[key]
    if (delta !== 0) return delta * sign
    return left.minute < right.minute ? -1 : 1
  })
}
