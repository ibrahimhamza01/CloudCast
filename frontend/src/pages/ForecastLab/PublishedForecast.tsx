import { useMemo, useState } from 'react'

import { Button } from '../../components/ui/Button.tsx'
import { Disclosure } from '../../components/ui/Disclosure.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { useComparison, useHistoryWindow, useOverview, usePublishedForecast } from '../../services/queries.ts'
import type { ForecastResponse, SeriesResponse } from '../../types/api.ts'
import { formatUnsignedPercent } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { AnalyticalChart, type ChartLine } from './AnalyticalChart.tsx'
import { ForecastTable } from './ForecastTable.tsx'
import { StatList } from './StatList.tsx'
import {
  addMinutes,
  axisTitle,
  baselinePhrase,
  formatCount,
  formatDemand,
  formatMetric,
  formatSignedMetric,
  forecastFileName,
  forecastRows,
  matchingMetricRow,
} from './forecastLogic.ts'
import styles from './ForecastLab.module.css'

const HEADERS = ['forecast_lead_minutes', 'target_timestamp_utc', 'predicted_demand', 'recorded_demand', 'forecast_error']

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

export function PublishedForecast() {
  return (
    <Disclosure title="Published day-ahead forecast">
      <PublishedBody />
    </Disclosure>
  )
}

function PublishedBody() {
  const published = usePublishedForecast(true)
  const overview = useOverview()
  const comparison = useComparison('fixed_origin_test', 1440)
  const forecast = published.data
  const history = useHistoryWindow(forecast ? addMinutes(forecast.origin, -120) : null, forecast?.origin ?? null)
  const palette = useChartTheme()
  const [showActuals, setShowActuals] = useState(true)

  const chart = useMemo(() => {
    if (!forecast || !history.data) return null
    return buildPublishedChart(history.data, forecast, showActuals, palette.observed, palette.forecast)
  }, [forecast, history.data, palette.forecast, palette.observed, showActuals])

  if (published.isPending) {
    return (
      <p className={styles.notice} role="status">
        Loading the saved day-ahead forecast.
      </p>
    )
  }
  if (published.isError || !forecast) {
    return (
      <ErrorState
        title="The published forecast is unavailable"
        message={messageOf(published.error, 'The saved day-ahead forecast could not be loaded.')}
        onRetry={() => void queryClient.invalidateQueries({ queryKey: ['forecast', 'published'] })}
      />
    )
  }

  const row = matchingMetricRow(
    comparison.data?.rows ?? [],
    forecast.model,
    'raw',
    'h_step_predictions/test_metrics.csv',
  )
  const reference = overview.data?.test_performance?.reference_comparisons.find(
    (item) => item.mode === 'fixed' && item.horizon === 1440,
  )
  const fileName = forecastFileName(forecast.origin, forecast.horizon, 'published-forecast')

  const metrics = row?.metrics
  return (
    <>
      <p className={styles.note}>
        Saved forecast issued at {formatUtc(forecast.origin, true)}, looking 1,440 minutes ahead. It was not recomputed, and it is not a new forecast from the end of 16 May 2024.
      </p>
      <div className={styles.stage}>
        <div className={styles.chartColumn}>
          {chart?.lines ? (
            <div className={styles.figure}>
              <ul className={styles.legend}>
                <li><i className={styles.observedKey} /> Recorded demand</li>
                <li><i className={styles.forecastKey} /> Predicted demand</li>
                <li><i className={styles.periodKey} /> Forecast period</li>
              </ul>
              <AnalyticalChart
                lines={chart.lines}
                mark={{ at: forecast.origin, label: 'Starting point', regionEnd: chart.regionEnd }}
                yTitle={axisTitle(forecast.unit)}
                viewKey={`published|${showActuals ? 'actuals' : 'forecast'}`}
                exportName={fileName}
                exportHeaders={HEADERS}
                exportRows={forecastRows(forecast.points, showActuals)}
                height={380}
                emptyLabel="The published forecast has no points to draw."
                toolbar={
                  <label className={styles.check}>
                    <input type="checkbox" checked={showActuals} onChange={(event) => setShowActuals(event.target.checked)} />
                    Show recorded Day 5 outcomes
                  </label>
                }
              />
            </div>
          ) : (
            <div className={styles.plotHold}>
              <p>
                {history.isError
                  ? messageOf(history.error, 'The hours before the starting point could not be loaded.')
                  : chart && 'message' in chart
                    ? chart.message
                    : 'Loading the hours before the starting point.'}
              </p>
              {history.isError ? <Button onClick={() => void history.refetch()}>Retry</Button> : null}
            </div>
          )}
        </div>
        <div className={styles.reading}>
          <h3>Fixed-origin scores</h3>
          {metrics?.RMSE != null ? (
            <StatList
              items={[
                { label: 'RMSE', value: formatMetric(metrics.RMSE), hint: 'Root mean squared error of this saved 1,440-step path.' },
                { label: 'MAE', value: metrics.MAE == null ? '—' : formatMetric(metrics.MAE), hint: 'Mean absolute error, recorded minus predicted in absolute value.' },
                { label: 'sMAPE', value: metrics.sMAPE == null ? '—' : `${formatMetric(metrics.sMAPE)}%`, hint: 'Symmetric MAPE from the published fixed-origin scores.' },
                { label: 'Bias', value: metrics.Bias == null ? '—' : formatSignedMetric(metrics.Bias), hint: 'Mean error, recorded minus predicted.' },
                { label: 'Minutes', value: row?.n == null ? '1,440' : formatCount(row.n) },
                { label: 'Starting point', value: formatUtc(forecast.origin, true) },
              ]}
            />
          ) : comparison.isError ? (
            <p>{messageOf(comparison.error, 'The published fixed-origin scores could not be loaded.')}</p>
          ) : (
            <p className={styles.notice} role="status">Loading the published fixed-origin scores.</p>
          )}
          {reference ? (
            <p className={styles.note}>
              Against {baselinePhrase(reference.baseline)}, RMSE is {formatUnsignedPercent(reference.improvement_percent)} {reference.improvement_percent >= 0 ? 'lower' : 'higher'}.
              {reference.improvement_percent < 0 ? ' The day-ahead path does not beat that reference. The unfavorable comparison is the published result.' : ''}
              {' '}This fixed-origin experiment is separate from the rolling-origin scores. The operational coefficients were fitted through {formatUtc(forecast.fit_through, true)}.
            </p>
          ) : null}
        </div>
      </div>
      <Disclosure title="Day-ahead minutes">
        <ForecastTable points={forecast.points} fileName={fileName} revealOutcomes={showActuals} />
      </Disclosure>
    </>
  )
}

function buildPublishedChart(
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
  const anchor = history.find((point) => point.minute === forecast.origin)
  if (!anchor) return { lines: null, message: 'The recorded series does not include the published starting point.' }
  const observedMinutes = history.map((point) => point.minute)
  const observedValues = history.map((point) => point.total_generated_tokens)
  const observedHover = history.map((point) => `${formatUtc(point.minute, true)}<br>Recorded demand  ${formatDemand(point.total_generated_tokens)}`)
  if (showActuals) {
    for (const point of forecast.points) {
      if (point.actual === null || !Number.isFinite(point.actual)) continue
      observedMinutes.push(point.target)
      observedValues.push(point.actual)
      observedHover.push(
        `${formatUtc(point.target, true)}<br>Recorded demand  ${formatDemand(point.actual)}<br>Predicted demand  ${formatDemand(point.prediction)}`,
      )
    }
  }
  return {
    regionEnd: forecast.points[forecast.points.length - 1]?.target ?? forecast.origin,
    lines: [
      {
        name: 'Recorded demand',
        minutes: observedMinutes,
        values: observedValues,
        hover: observedHover,
        color: observedColor,
        width: 1.6,
      },
      {
        name: 'Predicted demand',
        minutes: [forecast.origin, ...forecast.points.map((point) => point.target)],
        values: [anchor.total_generated_tokens, ...forecast.points.map((point) => point.prediction)],
        hover: [
          `${formatUtc(forecast.origin, true)}<br>Starting point. This recorded value is not a forecast.`,
          ...forecast.points.map((point) => `${formatUtc(point.target, true)}<br>Predicted demand  ${formatDemand(point.prediction)}`),
        ],
        color: forecastColor,
        width: 2,
      },
    ],
  }
}
