import { useMemo } from 'react'

import { ChartErrorBoundary } from '../../components/charts/ChartFrame.tsx'
import { CloudChart } from '../../components/charts/CloudChart.tsx'
import { TextLink } from '../../components/ui/Button.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { usePreviewForecast, usePreviewHistory } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { ForecastResponse, SeriesResponse } from '../../types/api.ts'
import { formatTokens } from '../../utils/format.ts'
import { formatUtc, formatUtcClock, toPlotDate } from '../../utils/time.ts'
import styles from './Home.module.css'

type PreparedPreview = {
  observedX: string[]
  observedY: number[]
  observedHover: string[]
  forecastX: string[]
  forecastY: number[]
  origin: string
  end: string
}

function sameInstant(left: string, right: string): boolean {
  return new Date(left).getTime() === new Date(right).getTime()
}

function prepare(series: SeriesResponse, forecast: ForecastResponse): PreparedPreview | null {
  if (series.resolution.method !== 'full_resolution') return null
  const history = series.observations
  const originPoint = history[history.length - 1]
  if (!originPoint || history.length < 2 || forecast.points.length === 0) return null
  if (!sameInstant(originPoint.minute, forecast.origin)) return null
  if (!Number.isFinite(originPoint.total_generated_tokens)) return null
  if (forecast.points.some((point) => !Number.isFinite(point.prediction))) return null

  const observed = history.map((point) => ({
    minute: point.minute,
    value: point.total_generated_tokens,
    forecastValue: undefined as number | undefined,
  }))
  for (const point of forecast.points) {
    if (point.actual == null || !Number.isFinite(point.actual)) continue
    observed.push({ minute: point.target, value: point.actual, forecastValue: point.prediction })
  }
  const lastCompared = [...forecast.points].reverse().find((point) => point.actual != null)

  return {
    observedX: observed.map((point) => point.minute),
    observedY: observed.map((point) => point.value),
    observedHover: observed.map((point) => {
      const lines = [`${formatUtcClock(point.minute)}`, `Observed  ${formatTokens(point.value)}`]
      if (point.forecastValue != null) lines.push(`Forecast  ${formatTokens(point.forecastValue)}`)
      return lines.join('<br>')
    }),
    forecastX: [forecast.origin, ...forecast.points.map((point) => point.target)],
    forecastY: [originPoint.total_generated_tokens, ...forecast.points.map((point) => point.prediction)],
    origin: forecast.origin,
    end: lastCompared?.target ?? forecast.points[forecast.points.length - 1].target,
  }
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'The forecast preview could not be loaded.'
}

function retryPreview() {
  void queryClient.invalidateQueries({ queryKey: ['series', 'preview'] })
  void queryClient.invalidateQueries({ queryKey: ['forecast', 'preview'] })
}

export function ForecastPreview() {
  const history = usePreviewHistory()
  const forecast = usePreviewForecast()
  const palette = useChartTheme()
  const prepared = history.data && forecast.data ? prepare(history.data, forecast.data) : null

  const layout = useMemo(() => {
    if (!prepared || !forecast.data) return null
    const base = baseLayout(palette)
    const originX = toPlotDate(prepared.origin)
    const endX = toPlotDate(prepared.end)
    const unit = forecast.data.unit
    return {
      ...base,
      paper_bgcolor: palette.canvas,
      plot_bgcolor: palette.canvas,
      dragmode: false as const,
      showlegend: false,
      margin: { l: 68, r: 8, t: 22, b: 46 },
      shapes: [
        {
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: originX,
          x1: endX,
          y0: 0,
          y1: 1,
          fillcolor: palette.wash,
          line: { width: 0 },
          layer: 'below',
        },
        {
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: originX,
          x1: originX,
          y0: 0,
          y1: 1,
          line: { color: palette.origin, width: 1 },
        },
      ],
      annotations: [
        {
          x: originX,
          y: 1,
          xref: 'x',
          yref: 'paper',
          xanchor: 'left',
          yanchor: 'bottom',
          xshift: 6,
          text: 'Origin',
          showarrow: false,
          font: { family: base.font.family, size: 11, color: palette.muted },
        },
      ],
      xaxis: {
        ...base.xaxis,
        title: { text: 'Time (UTC)', font: base.font },
        tickformat: '%H:%M',
        nticks: 5,
        fixedrange: true,
      },
      yaxis: {
        ...base.yaxis,
        title: { text: unit.charAt(0).toUpperCase() + unit.slice(1), font: base.font },
        tickformat: ',.0f',
        fixedrange: true,
      },
    }
  }, [forecast.data, palette, prepared])

  const traces = prepared
    ? [
        {
          type: 'scatter',
          mode: 'lines',
          name: 'Observed',
          x: prepared.observedX.map((minute) => toPlotDate(minute)),
          y: prepared.observedY,
          customdata: prepared.observedHover,
          hovertemplate: '%{customdata}<extra></extra>',
          line: { color: palette.observed, width: 1.6 },
        },
        {
          type: 'scatter',
          mode: 'lines',
          name: 'Forecast',
          x: prepared.forecastX.map((minute) => toPlotDate(minute)),
          y: prepared.forecastY,
          hoverinfo: 'skip',
          line: { color: palette.forecast, width: 2 },
        },
      ]
    : []

  const failed = history.isError || forecast.isError
  const pending = history.isPending || forecast.isPending

  return (
    <div className={styles.figure}>
      <p className={styles.figureLead}>
        Using observations available at a selected point in time, CloudCast estimates how token demand may evolve over
        the next several minutes.
      </p>
      <ul className={styles.legend}>
        <li>
          <i className={styles.observedKey} />
          Observed
        </li>
        <li>
          <i className={styles.forecastKey} />
          Forecast
        </li>
        <li>
          <i className={styles.periodKey} />
          Forecast period
        </li>
      </ul>
      {pending ? (
        <p className={styles.plotStatus} role="status">
          Loading a historical forecast from the selected model.
        </p>
      ) : null}
      {failed ? (
        <div className={styles.plotStatus}>
          <ErrorState
            title="The forecast preview is unavailable"
            message={messageOf(history.error ?? forecast.error)}
            onRetry={retryPreview}
          />
        </div>
      ) : null}
      {!pending && !failed && (!prepared || !layout) ? (
        <div className={styles.plotStatus}>
          <ErrorState
            title="The forecast preview could not be drawn"
            message="The historical window and the model path did not align, so no figure was shown."
            onRetry={retryPreview}
          />
        </div>
      ) : null}
      {prepared && layout && forecast.data ? (
        <>
          <div className={styles.plot}>
            <ChartErrorBoundary>
              <CloudChart
                data={traces}
                layout={layout}
                scrollZoom={false}
                revision={`${palette.canvas}|${palette.forecast}|${palette.observed}|${palette.wash}`}
              />
            </ChartErrorBoundary>
          </div>
          <p className={styles.caption}>
            The gray line is recorded demand. The blue line is the {forecast.data.horizon}-minute forecast from{' '}
            {formatUtc(forecast.data.origin, true)}, calculated only from observations available at that minute. The gray
            line continues through the shaded period so the forecast can be compared with what actually followed.
          </p>
          <details className={styles.details}>
            <summary>About this forecast</summary>
            <p>{noteFor(forecast.data)}</p>
          </details>
          <p className={styles.later}>
            <TextLink to="/forecast">Open the forecasting workspace</TextLink>
            <span>Not built in this phase.</span>
          </p>
        </>
      ) : null}
    </div>
  )
}

function noteFor(forecast: ForecastResponse): string {
  const comparison =
    forecast.actual_availability.status === 'complete'
      ? 'Demand after the origin is shown only for comparison.'
      : 'Some minutes after the origin have no recorded demand to compare.'
  return `This is one historical forecast, not a rolling evaluation and not live telemetry. The origin, ${formatUtc(forecast.origin, true)}, is midday on the held-out test day. It was fixed before the path was drawn, not chosen for a flattering error. The horizon is ${forecast.horizon} minutes, the study’s primary evaluation length. The ${forecast.parameter_set} coefficients were fit through ${formatUtc(forecast.fit_through, true)} and were not updated with later observations. The model is ${forecast.model}. No prediction interval is drawn, because the study did not produce one. ${comparison}`
}
