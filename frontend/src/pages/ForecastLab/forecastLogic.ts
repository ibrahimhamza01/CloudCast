import type {
  ComparisonRow,
  ForecastPoint,
  ForecastStateResponse,
  ReplayCatalogOption,
} from '../../types/api.ts'
import { formatUtc } from '../../utils/time.ts'

export type ParameterSetName = 'operational' | 'validation'

export type ForecastRequest = {
  origin: string
  horizon: number
  parameter_set: ParameterSetName
}

export type ForecastDraft = {
  date: string
  time: string
  horizonText: string
  parameterSet: ParameterSetName
  contextMinutes: number
}

export type DraftCheck =
  | { status: 'pending' }
  | { status: 'invalid'; message: string }
  | { status: 'ready'; request: ForecastRequest }

export type PathMetrics = {
  count: number
  mae: number
  rmse: number
  smape: number
  meanError: number
}

export type DemandSummary = {
  minutes: number
  final: ForecastPoint
  average: number
  minimum: number
  maximum: number
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const HORIZON_PATTERN = /^[1-9]\d*$/

const demandFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const estimateFormat = new Intl.NumberFormat('en-US', {
  maximumSignificantDigits: 6,
  useGrouping: false,
})
const metricFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const signedFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
})

export const SELECTED_MODEL = 'SARIMA(0,1,1)(1,0,0)[1440]'

export type EvaluationChoice = {
  split: 'test' | 'validation'
  horizon: number
  model: string
  scale: string
}

export const DEFAULT_EVALUATION: EvaluationChoice = {
  split: 'test',
  horizon: 15,
  model: SELECTED_MODEL,
  scale: 'raw',
}

const MODEL_RANK = ['Average', 'Naive', 'Drift', 'Seasonal naive', 'SMA 5', 'SES 0.2']

const FRIENDLY_MODELS: Record<string, string> = {
  Average: 'Historical average',
  Naive: 'Naive (last value)',
  Drift: 'Drift',
  'Seasonal naive': 'Seasonal naive',
  'SMA 5': 'Simple moving average (5)',
  'SES 0.2': 'Simple exponential smoothing (0.2)',
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-US')
}

export function formatDemand(value: number): string {
  return demandFormat.format(value)
}

export function formatMetric(value: number): string {
  return metricFormat.format(value)
}

export function formatSignedMetric(value: number): string {
  return signedFormat.format(value)
}

export function formatEstimate(value: number): string {
  return estimateFormat.format(value)
}

export function formatCoefficient(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 12, useGrouping: false }).format(value)
}

export function axisTitle(unit: string | undefined): string {
  if (!unit || unit === 'generated tokens/minute') return 'Generated tokens per minute'
  return unit
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export function originFromDraft(draft: Pick<ForecastDraft, 'date' | 'time'>): string | null {
  if (!DATE_PATTERN.test(draft.date) || !TIME_PATTERN.test(draft.time)) return null
  const iso = `${draft.date}T${draft.time}:00Z`
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return null
  if (parsed.toISOString().replace(/\.\d{3}Z$/, 'Z') !== iso) return null
  return iso
}

export function parseHorizon(value: string): number | null {
  if (!HORIZON_PATTERN.test(value)) return null
  const horizon = Number(value)
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 1440) return null
  return horizon
}

export function normalizeTime(value: string): string {
  const match = /^(\d{2}:\d{2})/.exec(value)
  return match ? match[1] : value
}

function isoFromMs(value: number): string {
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export function validateDraft(state: ForecastStateResponse | undefined, draft: ForecastDraft): DraftCheck {
  if (!state) return { status: 'pending' }
  const origin = originFromDraft(draft)
  if (!origin) {
    return {
      status: 'invalid',
      message: 'Enter the forecast starting point as a UTC date and a UTC time on a whole minute.',
    }
  }
  const horizon = parseHorizon(draft.horizonText)
  if (horizon === null) {
    return {
      status: 'invalid',
      message: 'How far ahead must be a whole number of minutes from 1 through 1,440. 1,440 minutes is 24 hours.',
    }
  }
  const chosen = state.parameter_sets[draft.parameterSet]
  const originMs = Date.parse(origin)
  const earliest = Date.parse(chosen.legal_origins.start)
  const latest = Date.parse(chosen.legal_origins.end)
  if (originMs < earliest) {
    const fitted = formatUtc(chosen.fit_through, true)
    return {
      status: 'invalid',
      message:
        draft.parameterSet === 'operational'
          ? `The operational coefficients were fitted through ${fitted}. Choose a starting point at or after that minute. Earlier minutes were used to estimate the coefficients, so they are not valid starting points for this parameter set.`
          : `The validation coefficients were fitted through ${fitted}. Choose a starting point at or after that minute. Earlier minutes were used to estimate those coefficients.`,
    }
  }
  if (draft.parameterSet === 'operational') {
    if (originMs > latest) {
      return {
        status: 'invalid',
        message: `The historical record ends at ${formatUtc(chosen.legal_origins.end, true)}. Choose a starting point at or before that minute.`,
      }
    }
    return { status: 'ready', request: { origin, horizon, parameter_set: draft.parameterSet } }
  }
  const window = chosen.target_window
  if (!window) {
    return { status: 'invalid', message: 'Validation forecasts are only available inside the validation day.' }
  }
  const firstTarget = originMs + 60_000
  const lastTarget = originMs + horizon * 60_000
  const windowStart = Date.parse(window.start)
  const windowEnd = Date.parse(window.end)
  if (firstTarget < windowStart || lastTarget > windowEnd || originMs > latest) {
    const day = formatUtc(window.start).replace(' UTC', '')
    return {
      status: 'invalid',
      message: `A ${horizon}-minute forecast from ${formatUtc(origin, true)} would run through ${formatUtc(isoFromMs(lastTarget), true)}. With the validation coefficients, every predicted minute must fall on ${day}, through ${formatUtc(window.end, true)}. Shorten how far ahead or choose a different starting point. Nothing was changed automatically.`,
    }
  }
  return { status: 'ready', request: { origin, horizon, parameter_set: draft.parameterSet } }
}

export function sameRequest(left: ForecastRequest, right: ForecastRequest): boolean {
  return left.origin === right.origin && left.horizon === right.horizon && left.parameter_set === right.parameter_set
}

export function summarizeForecast(points: ForecastPoint[]): DemandSummary | null {
  if (points.length === 0) return null
  let sum = 0
  let minimum = Number.POSITIVE_INFINITY
  let maximum = Number.NEGATIVE_INFINITY
  for (const point of points) {
    if (!Number.isFinite(point.prediction)) return null
    sum += point.prediction
    if (point.prediction < minimum) minimum = point.prediction
    if (point.prediction > maximum) maximum = point.prediction
  }
  return {
    minutes: points.length,
    final: points[points.length - 1],
    average: sum / points.length,
    minimum,
    maximum,
  }
}

/**
 * Scores one forecast path on matched minutes.
 * Error is recorded demand minus predicted demand.
 * sMAPE matches the research definition: 200 * mean(|error| / (|recorded| + |predicted|)).
 * A zero denominator contributes 0 and remains in the average.
 */
export function pathMetrics(points: Array<{ prediction: number; actual: number | null }>): PathMetrics | null {
  const matched = points.filter(
    (point): point is { prediction: number; actual: number } =>
      point.actual !== null && Number.isFinite(point.actual) && Number.isFinite(point.prediction),
  )
  if (matched.length === 0) return null
  const count = matched.length
  let absoluteSum = 0
  let squareSum = 0
  let errorSum = 0
  let smapeSum = 0
  for (const point of matched) {
    const error = point.actual - point.prediction
    absoluteSum += Math.abs(error)
    squareSum += error * error
    errorSum += error
    const denominator = Math.abs(point.actual) + Math.abs(point.prediction)
    if (denominator > 0) smapeSum += Math.abs(error) / denominator
  }
  return {
    count,
    mae: absoluteSum / count,
    rmse: Math.sqrt(squareSum / count),
    smape: 200 * (smapeSum / count),
    meanError: errorSum / count,
  }
}

export function modelLabel(model: string, scale: string, selected: boolean): string {
  if (selected && scale === 'raw') return 'Selected SARIMA'
  const name = FRIENDLY_MODELS[model] ?? model
  if (scale === 'log') return `${name} (log scale)`
  return name
}

export function baselinePhrase(name: string): string {
  if (name === 'SES 0.2') return 'simple exponential smoothing (0.2)'
  if (name === 'Seasonal naive') return 'a seasonal naive forecast, which repeats the same minute from one day earlier'
  if (name === 'Naive') return 'a naive forecast of the last recorded minute'
  if (name === 'Average') return 'the historical average'
  if (name === 'Drift') return 'a drift forecast'
  if (name === 'SMA 5') return 'a five-minute moving average'
  return name
}

export function sortCatalog(options: ReplayCatalogOption[]): ReplayCatalogOption[] {
  return [...options].sort((left, right) => {
    if (left.selected !== right.selected) return left.selected ? -1 : 1
    const leftRank = MODEL_RANK.indexOf(left.model)
    const rightRank = MODEL_RANK.indexOf(right.model)
    const leftScore = leftRank === -1 ? 100 : leftRank
    const rightScore = rightRank === -1 ? 100 : rightRank
    if (leftScore !== rightScore) return leftScore - rightScore
    if (left.scale !== right.scale) return left.scale.localeCompare(right.scale)
    return left.model.localeCompare(right.model)
  })
}

export function matchingMetricRow(
  rows: ComparisonRow[],
  model: string,
  scale: string,
  preferredSource: string,
): ComparisonRow | null {
  return rows.find((row) => row.model === model && row.scale === scale && row.source === preferredSource) ?? null
}

export function forecastRows(
  points: ForecastPoint[],
  includeOutcomes: boolean,
): Array<Array<string | number | null>> {
  return points.map((point) => [
    point.lead,
    point.target,
    point.prediction,
    includeOutcomes ? point.actual : null,
    includeOutcomes ? point.error : null,
  ])
}

export function forecastFileName(origin: string, horizon: number, suffix: string): string {
  return `cloudcast-${suffix}-${origin.replaceAll(':', '')}-h${horizon}.csv`
}
