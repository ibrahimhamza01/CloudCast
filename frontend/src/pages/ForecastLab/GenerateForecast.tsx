import { useMemo, useState } from 'react'

import { Button } from '../../components/ui/Button.tsx'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import {
  FORECAST_PREVIEW,
  useForecastResult,
  useForecastState,
  useHistoryWindow,
  type ForecastRequest,
} from '../../services/queries.ts'
import type { ForecastResponse, SeriesResponse } from '../../types/api.ts'
import { formatUtc } from '../../utils/time.ts'
import { AnalyticalChart, type ChartLine } from './AnalyticalChart.tsx'
import { ForecastTable } from './ForecastTable.tsx'
import { PublishedForecast } from './PublishedForecast.tsx'
import { StatList } from './StatList.tsx'
import {
  addMinutes,
  axisTitle,
  formatCoefficient,
  formatCount,
  formatDemand,
  formatMetric,
  formatSignedMetric,
  forecastFileName,
  forecastRows,
  normalizeTime,
  originFromDraft,
  parseHorizon,
  pathMetrics,
  sameRequest,
  summarizeForecast,
  validateDraft,
  type ForecastDraft,
  type ParameterSetName,
} from './forecastLogic.ts'
import styles from './ForecastLab.module.css'

const HORIZONS = [
  { minutes: 1, label: '1 minute' },
  { minutes: 15, label: '15 minutes' },
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '60 minutes' },
  { minutes: 1440, label: '24 hours' },
]

const CONTEXTS = [
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '60 minutes' },
  { minutes: 180, label: '3 hours' },
  { minutes: 360, label: '6 hours' },
  { minutes: 1440, label: '24 hours' },
]

const HEADERS = ['forecast_lead_minutes', 'target_timestamp_utc', 'predicted_demand', 'recorded_demand', 'forecast_error']

const DEFAULT_REQUEST: ForecastRequest = {
  origin: FORECAST_PREVIEW.origin,
  horizon: FORECAST_PREVIEW.horizon,
  parameter_set: FORECAST_PREVIEW.parameterSet,
}

function defaultDraft(): ForecastDraft {
  return {
    date: FORECAST_PREVIEW.origin.slice(0, 10),
    time: FORECAST_PREVIEW.origin.slice(11, 16),
    horizonText: String(FORECAST_PREVIEW.horizon),
    parameterSet: FORECAST_PREVIEW.parameterSet,
    contextMinutes: 60,
  }
}

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

function sameInstant(left: string, right: string): boolean {
  return left === right || new Date(left).getTime() === new Date(right).getTime()
}

export function GenerateForecast() {
  const stateQuery = useForecastState()
  const [draft, setDraft] = useState(defaultDraft)
  const [submitted, setSubmitted] = useState<ForecastRequest>(DEFAULT_REQUEST)
  const [retained, setRetained] = useState<ForecastResponse | null>(null)
  const forecastQuery = useForecastResult(submitted)
  const displayed = forecastQuery.data ?? retained
  if (forecastQuery.data && forecastQuery.data !== retained) setRetained(forecastQuery.data)
  const identity = displayed ? `${displayed.origin}|${displayed.horizon}|${displayed.parameter_set}` : ''
  const [actualsFor, setActualsFor] = useState(identity)
  const [showActuals, setShowActuals] = useState(false)
  if (actualsFor !== identity) {
    setActualsFor(identity)
    setShowActuals(false)
  }
  const check = validateDraft(stateQuery.data, draft)
  const historyStart = displayed ? addMinutes(displayed.origin, -draft.contextMinutes) : null
  const historyQuery = useHistoryWindow(historyStart, displayed?.origin ?? null)
  const palette = useChartTheme()

  const parsedHorizon = parseHorizon(draft.horizonText)
  const dirty = displayed
    ? originFromDraft(draft) !== displayed.origin ||
      parsedHorizon !== displayed.horizon ||
      draft.parameterSet !== displayed.parameter_set
    : false
  const hasLaterActuals = (displayed?.actual_availability.observed_targets ?? 0) > 0

  const chart = useMemo(() => {
    if (!displayed || !historyQuery.data) return null
    return buildChart(historyQuery.data, displayed, showActuals && hasLaterActuals, palette.observed, palette.forecast)
  }, [displayed, hasLaterActuals, historyQuery.data, palette.forecast, palette.observed, showActuals])

  function updateDraft(patch: Partial<ForecastDraft>) {
    setDraft((current) => ({ ...current, ...patch }))
  }

  function generate() {
    if (check.status !== 'ready') return
    if (sameRequest(submitted, check.request)) {
      void forecastQuery.refetch()
      return
    }
    setSubmitted(check.request)
  }

  function reset() {
    setDraft(defaultDraft())
    if (sameRequest(submitted, DEFAULT_REQUEST)) void forecastQuery.refetch()
    else setSubmitted(DEFAULT_REQUEST)
  }

  const fileName = displayed ? forecastFileName(displayed.origin, displayed.horizon, 'forecast') : 'cloudcast-forecast.csv'
  const problemId = 'forecast-problem'

  return (
    <div>
      <div className={styles.controls}>
        <label className={styles.field} htmlFor="forecast-date">
          <span>Forecast starting date (UTC)</span>
          <input
            id="forecast-date"
            lang="en-GB"
            type="date"
            value={draft.date}
            autoComplete="off"
            onChange={(event) => updateDraft({ date: event.target.value })}
          />
        </label>
        <label className={styles.field} htmlFor="forecast-time">
          <span>Starting time (UTC)</span>
          <input
            id="forecast-time"
            className={styles.timeInput}
            lang="en-GB"
            type="time"
            step={60}
            value={draft.time}
            autoComplete="off"
            onChange={(event) => updateDraft({ time: normalizeTime(event.target.value) })}
          />
        </label>
        <div className={styles.field}>
          <span id="forecast-horizon-label">How far ahead?</span>
          <div className={styles.presets} role="group" aria-labelledby="forecast-horizon-label">
            {HORIZONS.map((preset) => (
              <button
                key={preset.minutes}
                type="button"
                className={styles.preset}
                aria-pressed={parsedHorizon === preset.minutes}
                onClick={() => updateDraft({ horizonText: String(preset.minutes) })}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
        <label className={styles.field} htmlFor="forecast-horizon">
          <span>Custom minutes</span>
          <input
            id="forecast-horizon"
            className={styles.horizonInput}
            type="number"
            inputMode="numeric"
            min={1}
            max={1440}
            step={1}
            value={draft.horizonText}
            aria-describedby={check.status === 'invalid' ? problemId : undefined}
            onChange={(event) => updateDraft({ horizonText: event.target.value })}
          />
        </label>
        <div className={styles.actions}>
          <Button
            variant="primary"
            onClick={generate}
            disabled={check.status !== 'ready' || (forecastQuery.isFetching && check.status === 'ready' && sameRequest(submitted, check.request))}
          >
            Generate forecast
          </Button>
          <Button onClick={reset}>Reset</Button>
        </div>
      </div>

      <div className={styles.advancedSlot}>
        <AdvancedSettings
          draft={draft}
          onContext={(contextMinutes) => updateDraft({ contextMinutes })}
          onParameterSet={(parameterSet) => updateDraft({ parameterSet })}
        />
      </div>

      {check.status === 'invalid' ? (
        <p id={problemId} className={styles.problem} role="alert">
          {check.message}
        </p>
      ) : null}
      {stateQuery.isPending ? (
        <p className={styles.notice} role="status">
          Checking which starting points this model allows.
        </p>
      ) : null}
      {stateQuery.isError ? (
        <ErrorState
          title="The forecast rules are unavailable"
          message={messageOf(stateQuery.error, 'The list of valid starting points could not be loaded.')}
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['forecast-state'] })}
        />
      ) : null}
      {dirty && displayed ? (
        <p className={styles.notice}>
          The chart still shows the forecast from {formatUtc(displayed.origin, true)}, {formatCount(displayed.horizon)} minutes ahead, using the {displayed.parameter_set} coefficients fitted through {formatUtc(displayed.fit_through, true)}. Generate a forecast to apply the settings above.
        </p>
      ) : null}
      {forecastQuery.isFetching ? (
        <p className={styles.notice} role="status">
          Generating the forecast from the fitted model.
        </p>
      ) : null}
      {forecastQuery.isError ? (
        <ErrorState
          title="The forecast could not be generated"
          message={messageOf(forecastQuery.error, 'The forecast request failed.')}
          onRetry={() => void forecastQuery.refetch()}
        />
      ) : null}

      <div className={styles.stage}>
        <div className={styles.chartColumn}>
          <div className={styles.figure}>
            <Legend showActuals={showActuals && hasLaterActuals} />
            {displayed && chart?.lines ? (
              <AnalyticalChart
                lines={chart.lines}
                mark={{ at: displayed.origin, label: 'Starting point', regionEnd: chart.regionEnd }}
                yTitle={axisTitle(displayed.unit)}
                viewKey={`${identity}|${draft.contextMinutes}|${showActuals ? 'actuals' : 'forecast'}`}
                exportName={fileName}
                exportHeaders={HEADERS}
                exportRows={forecastRows(displayed.points, showActuals && hasLaterActuals)}
                emptyLabel="The forecast has no points to draw."
                toolbar={
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={showActuals && hasLaterActuals}
                      disabled={!hasLaterActuals}
                      onChange={(event) => setShowActuals(event.target.checked)}
                    />
                    Show recorded outcomes
                  </label>
                }
              />
            ) : (
              <div className={styles.plotHold} role="status">
                <p>
                  {historyQuery.isError
                    ? messageOf(historyQuery.error, 'Recorded demand around the starting point could not be loaded.')
                    : chart && 'message' in chart
                      ? chart.message
                      : forecastQuery.isPending
                        ? 'Generating the forecast from the fitted model.'
                        : 'Loading recorded demand around the starting point.'}
                </p>
                {historyQuery.isError ? (
                  <Button onClick={() => void historyQuery.refetch()}>Retry</Button>
                ) : null}
              </div>
            )}
            {displayed ? (
              <p className={styles.caption}>
                The gray line is recorded demand and the blue line is predicted demand. They meet at the starting point so the path is continuous; that minute is recorded demand, not a forecast. The shaded band is the forecast period. Times are UTC.
                {showActuals && hasLaterActuals
                  ? ' Recorded demand after the starting point is shown where the trace has it.'
                  : ' Recorded demand after the starting point is hidden.'}
              </p>
            ) : null}
          </div>
        </div>
        <div>{displayed ? <ForecastReading forecast={displayed} showActuals={showActuals} /> : null}</div>
      </div>

      <DisclosureGroup>
        {displayed ? (
          <Disclosure title="Forecast minutes">
            <ForecastTable
              key={identity}
              points={displayed.points}
              fileName={fileName}
              revealOutcomes={showActuals && hasLaterActuals}
            />
          </Disclosure>
        ) : null}
        <PublishedForecast />
      </DisclosureGroup>
    </div>
  )
}

function Legend({ showActuals }: { showActuals: boolean }) {
  return (
    <ul className={styles.legend}>
      <li>
        <i className={styles.observedKey} />
        Recorded demand
      </li>
      <li>
        <i className={styles.forecastKey} />
        Predicted demand
      </li>
      <li>
        <i className={styles.periodKey} />
        Forecast period
      </li>
      {showActuals ? (
        <li>
          <i className={styles.observedKey} />
          Recorded after the starting point
        </li>
      ) : null}
    </ul>
  )
}

function buildChart(
  series: SeriesResponse,
  forecast: ForecastResponse,
  showActuals: boolean,
  observedColor: string,
  forecastColor: string,
): { lines: ChartLine[]; regionEnd: string } | { lines: null; message: string } {
  if (series.resolution.method !== 'full_resolution') {
    return { lines: null, message: 'The history request was downsampled, so the chart was not drawn.' }
  }
  const originMs = Date.parse(forecast.origin)
  const history = series.observations.filter(
    (point) => Number.isFinite(point.total_generated_tokens) && Date.parse(point.minute) <= originMs,
  )
  const originPoint = history.find((point) => sameInstant(point.minute, forecast.origin))
  if (!originPoint || history.length < 2 || forecast.points.length === 0) {
    return { lines: null, message: 'The recorded series does not include the forecast starting point, so the chart was not drawn.' }
  }
  if (forecast.points.some((point) => !Number.isFinite(point.prediction))) {
    return { lines: null, message: 'The forecast contained a non-numeric prediction, so the chart was not drawn.' }
  }

  const observed = history.map((point) => ({
    minute: point.minute,
    value: point.total_generated_tokens,
    hover: hoverText(point.minute, point.total_generated_tokens, undefined, sameInstant(point.minute, forecast.origin)),
  }))
  if (showActuals) {
    for (const point of forecast.points) {
      if (point.actual === null || !Number.isFinite(point.actual)) continue
      observed.push({
        minute: point.target,
        value: point.actual,
        hover: hoverText(point.target, point.actual, point.prediction, false),
      })
    }
  }

  const forecastMinutes = [forecast.origin, ...forecast.points.map((point) => point.target)]
  const forecastValues = [originPoint.total_generated_tokens, ...forecast.points.map((point) => point.prediction)]
  const forecastHover = [
    hoverText(forecast.origin, originPoint.total_generated_tokens, undefined, true),
    ...forecast.points.map((point) => {
      const recorded = showActuals && point.actual !== null ? point.actual : undefined
      return hoverText(point.target, recorded, point.prediction, false)
    }),
  ]

  return {
    regionEnd: forecast.points[forecast.points.length - 1].target,
    lines: [
      {
        name: 'Recorded demand',
        minutes: observed.map((point) => point.minute),
        values: observed.map((point) => point.value),
        hover: observed.map((point) => point.hover),
        color: observedColor,
        width: 1.6,
      },
      {
        name: 'Predicted demand',
        minutes: forecastMinutes,
        values: forecastValues,
        hover: forecastHover,
        color: forecastColor,
        width: 2,
      },
    ],
  }
}

function hoverText(minute: string, recorded: number | undefined, prediction: number | undefined, anchor: boolean): string {
  const lines = [formatUtc(minute, true)]
  if (anchor) lines.push('Starting point. This recorded value is not a forecast.')
  if (recorded !== undefined) lines.push(`Recorded demand  ${formatDemand(recorded)}`)
  if (prediction !== undefined) lines.push(`Predicted demand  ${formatDemand(prediction)}`)
  if (recorded !== undefined && prediction !== undefined) {
    lines.push(`Error (recorded − predicted)  ${formatSignedMetric(recorded - prediction)}`)
  }
  return lines.join('<br>')
}

function ForecastReading({ forecast, showActuals }: { forecast: ForecastResponse; showActuals: boolean }) {
  const summary = summarizeForecast(forecast.points)
  const metrics = pathMetrics(forecast.points)
  if (!summary) return null
  const availability = forecast.actual_availability
  const hasActuals = availability.observed_targets > 0
  const revealed = showActuals && hasActuals && metrics
  const setName = forecast.parameter_set === 'operational' ? 'operational' : 'validation'
  return (
    <div className={styles.reading}>
      <h2>Final predicted demand</h2>
      <p className={styles.heroLabel}>At {formatUtc(summary.final.target, true)}</p>
      <p className={styles.hero}>{formatDemand(summary.final.prediction)}</p>
      <p className={styles.heroUnit}>generated tokens per minute</p>
      <StatList
        items={[
          { label: 'Average', value: formatDemand(summary.average) },
          { label: 'Minimum', value: formatDemand(summary.minimum) },
          { label: 'Maximum', value: formatDemand(summary.maximum) },
          { label: 'Duration', value: `${formatCount(summary.minutes)} min` },
          {
            label: 'Recorded outcomes',
            value: availability.status === 'none'
              ? 'None in the trace'
              : `${formatCount(availability.observed_targets)} of ${formatCount(summary.minutes)}`,
          },
        ]}
      />
      <p className={styles.note}>
        From {formatUtc(forecast.origin, true)}, using the {setName} coefficients fitted through {formatUtc(forecast.fit_through, true)}. The starting minute remains recorded demand.
        {forecast.published_evaluation_horizon ? '' : ` ${formatCount(forecast.horizon)} minutes is not a published evaluation horizon.`}
      </p>
      {availability.status === 'none' ? (
        <p className={styles.note}>
          The targets extend beyond the historical trace, so this path cannot be compared with recorded outcomes. It is not a prediction of current operations.
        </p>
      ) : null}
      {hasActuals && !showActuals ? (
        <p className={styles.note}>
          Recorded outcomes for {formatCount(availability.observed_targets)} minutes stay hidden.
          {availability.status === 'partial' ? ` ${formatCount(availability.unobserved_targets)} minutes were not recorded.` : ''}
        </p>
      ) : null}
      {revealed ? (
        <>
          <h3>Path error</h3>
          <StatList
            items={[
              { label: 'MAE', value: formatMetric(metrics.mae), hint: 'Mean absolute error: the average of |recorded − predicted| on the matched minutes.' },
              { label: 'RMSE', value: formatMetric(metrics.rmse), hint: 'Root mean squared error. Larger misses count more than they do in MAE.' },
              { label: 'sMAPE', value: `${formatMetric(metrics.smape)}%`, hint: 'Symmetric MAPE from the research definition: 200 times the average of |recorded − predicted| / (|recorded| + |predicted|). A zero denominator contributes 0 and stays in the average.' },
              { label: 'Mean error', value: formatSignedMetric(metrics.meanError), hint: 'Recorded minus predicted, averaged over the matched minutes. Positive means the forecast was lower than recorded demand.' },
            ]}
          />
          <p className={styles.note}>
            {availability.status === 'complete'
              ? `Scored on all ${formatCount(metrics.count)} minutes.`
              : `Scored on ${formatCount(metrics.count)} matched minutes. ${formatCount(availability.unobserved_targets)} minutes extend past the trace and are not scored.`}
            {' '}{metrics.meanError > 0 ? 'On average the forecast was lower than recorded demand.' : metrics.meanError < 0 ? 'On average the forecast was higher than recorded demand.' : 'On average the forecast matched the recorded level.'}
            {' '}These figures use one starting point. MAE, RMSE, and mean error are in generated tokens per minute. sMAPE is a percentage.
          </p>
        </>
      ) : null}
    </div>
  )
}

function AdvancedSettings({
  draft,
  onContext,
  onParameterSet,
}: {
  draft: ForecastDraft
  onContext: (minutes: number) => void
  onParameterSet: (parameterSet: ParameterSetName) => void
}) {
  const stateQuery = useForecastState()
  const state = stateQuery.data
  const chosen = state?.parameter_sets[draft.parameterSet]
  return (
    <Disclosure title="Advanced settings">
      <div className={styles.advanced}>
        <fieldset className={styles.choices}>
          <legend>Parameter set</legend>
          <label>
            <input
              type="radio"
              name="forecast-parameter-set"
              checked={draft.parameterSet === 'operational'}
              onChange={() => onParameterSet('operational')}
            />
            <span>
              <strong>Operational.</strong> The default. These coefficients were fitted through the end of 15 May 2024 and used for the final Day 5 evaluation.
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="forecast-parameter-set"
              checked={draft.parameterSet === 'validation'}
              onChange={() => onParameterSet('validation')}
            />
            <span>
              <strong>Validation.</strong> Coefficients were fitted through the end of 14 May 2024. Every predicted minute must stay on 15 May 2024.
            </span>
          </label>
        </fieldset>
        {chosen ? (
          <p className={styles.note}>
            The next forecast will use the {chosen.name} coefficients fitted through {formatUtc(chosen.fit_through, true)}. Moving-average coefficient {formatCoefficient(chosen.coefficients.theta1)}. Seasonal autoregressive coefficient {formatCoefficient(chosen.coefficients.Phi1)}. {chosen.legal_origins.rule}
          </p>
        ) : null}
        <label className={styles.field} htmlFor="forecast-context">
          <span>History shown</span>
          <select
            id="forecast-context"
            value={draft.contextMinutes}
            onChange={(event) => onContext(Number(event.target.value))}
          >
            {CONTEXTS.map((option) => (
              <option key={option.minutes} value={option.minutes}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <p className={styles.note}>
          History shown changes the chart only. The model still uses the recorded series through the starting point, not just the minutes drawn before it.
        </p>
        {state ? (
          <p className={styles.note}>
            The model is {state.model}, on the {state.scale} scale, with a seasonal period of {state.seasonal_period.toLocaleString('en-US')} minutes. Forecasts can run from {state.supported_horizons.minimum} through {state.supported_horizons.maximum.toLocaleString('en-US')} minutes. The published evaluations used {state.published_evaluation_horizons.join(', ')} minutes. Prediction intervals were not produced.
          </p>
        ) : null}
      </div>
    </Disclosure>
  )
}
