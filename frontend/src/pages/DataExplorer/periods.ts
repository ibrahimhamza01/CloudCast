import type { DatasetResponse, WorkloadRecord } from '../../types/api.ts'

const MINUTE = 60_000
const DAY = 1440 * MINUTE

export type Period = { id: string; start: string; end: string }

export type PeriodOption = Period & {
  label: string
  group: 'dataset' | 'study' | 'day'
  observations: number
}

export type DayInfo = { index: number; start: string; end: string; date: string; label: string }

const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })

export function isoMinute(ms: number): string {
  return new Date(ms).toISOString().replace(/:\d{2}\.\d{3}Z$/, ':00Z')
}

/** Whole UTC days covered by the recorded range. */
export function recordedDays(dataset: DatasetResponse): DayInfo[] {
  const first = Date.parse(dataset.range.start)
  const last = Date.parse(dataset.range.end)
  const days: DayInfo[] = []
  for (let start = first, index = 1; start + DAY - MINUTE <= last; start += DAY, index += 1) {
    const iso = isoMinute(start)
    days.push({
      index,
      start: iso,
      end: isoMinute(start + DAY - MINUTE),
      date: iso.slice(0, 10),
      label: `Day ${index} · ${dayFormat.format(new Date(start))}`,
    })
  }
  return days
}

function dayIndex(dataset: DatasetResponse, iso: string): number {
  return Math.floor((Date.parse(iso) - Date.parse(dataset.range.start)) / DAY) + 1
}

export function daySpan(dataset: DatasetResponse, start: string, end: string): string {
  const first = dayIndex(dataset, start)
  const last = dayIndex(dataset, end)
  return first === last ? `Day ${first}` : `Days ${first}–${last}`
}

export function periodOptions(dataset: DatasetResponse): PeriodOption[] {
  const parts = dataset.partitions.estimation_validation_test
  const study = (id: string, name: string, window: { start: string; end: string; observations: number }): PeriodOption => ({
    id,
    label: `${name} (${daySpan(dataset, window.start, window.end)})`,
    group: 'study',
    start: window.start,
    end: window.end,
    observations: window.observations,
  })
  return [
    {
      id: 'full',
      label: 'Full dataset',
      group: 'dataset',
      start: dataset.range.start,
      end: dataset.range.end,
      observations: dataset.observation_count,
    },
    study('initial_estimation', 'Initial estimation', parts.initial_estimation),
    study('validation', 'Validation', parts.validation),
    study('test', 'Testing', parts.test),
    study('final_training', 'Final training', parts.final_training_refit),
    ...recordedDays(dataset).map((day) => ({
      id: `day-${day.index}`,
      label: day.label,
      group: 'day' as const,
      start: day.start,
      end: day.end,
      observations: 1440,
    })),
  ]
}

export type RangeDraft = { startDate: string; startTime: string; endDate: string; endTime: string }

export function draftFromPeriod(period: Period): RangeDraft {
  return {
    startDate: period.start.slice(0, 10),
    startTime: period.start.slice(11, 16),
    endDate: period.end.slice(0, 10),
    endTime: period.end.slice(11, 16),
  }
}

export function validateRange(
  draft: RangeDraft,
  dataset: DatasetResponse,
): { ok: true; period: Period } | { ok: false; message: string } {
  const pattern = /^\d{4}-\d{2}-\d{2}$/
  const time = /^\d{2}:\d{2}$/
  const startTime = draft.startTime.slice(0, 5)
  const endTime = draft.endTime.slice(0, 5)
  if (!pattern.test(draft.startDate) || !time.test(startTime)) return { ok: false, message: 'Enter a complete UTC start date and time.' }
  if (!pattern.test(draft.endDate) || !time.test(endTime)) return { ok: false, message: 'Enter a complete UTC end date and time.' }
  const start = `${draft.startDate}T${startTime}:00Z`
  const end = `${draft.endDate}T${endTime}:00Z`
  const startMs = Date.parse(start)
  const endMs = Date.parse(end)
  if (!Number.isFinite(startMs) || isoMinute(startMs) !== start) return { ok: false, message: 'The start is not a valid UTC date and time.' }
  if (!Number.isFinite(endMs) || isoMinute(endMs) !== end) return { ok: false, message: 'The end is not a valid UTC date and time.' }
  if (startMs > endMs) return { ok: false, message: 'The start must be at or before the end.' }
  if (startMs < Date.parse(dataset.range.start) || endMs > Date.parse(dataset.range.end)) {
    return {
      ok: false,
      message: `The range must stay within the recorded period, ${dataset.range.start.slice(0, 16).replace('T', ' ')} to ${dataset.range.end.slice(0, 16).replace('T', ' ')} UTC.`,
    }
  }
  return { ok: true, period: { id: 'custom', start, end } }
}

export function recordsIn(records: WorkloadRecord[], period: Period): WorkloadRecord[] {
  return records.filter((row) => row.minute >= period.start && row.minute <= period.end)
}
