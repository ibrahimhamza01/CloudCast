import { useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '../../components/ui/Button.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { useDataset, useForecastState, useHistoryWindow, useReplayCatalog, useReplayRecords } from '../../services/queries.ts'
import type { ReplayCatalogOption, ReplayPoint, SeriesPoint } from '../../types/api.ts'
import { formatUtc } from '../../utils/time.ts'
import { AnalyticalChart, type ChartLine } from './AnalyticalChart.tsx'
import {
  addMinutes,
  formatDemand,
  formatMetric,
  formatSignedMetric,
  formatCount,
  modelLabel,
  pathMetrics,
  sortCatalog,
  type EvaluationChoice,
} from './forecastLogic.ts'
import { StatList } from './StatList.tsx'
import styles from './ForecastLab.module.css'

const SPEEDS = [
  { value: '1', label: '1 min/s' },
  { value: '15', label: '15 min/s' },
  { value: '60', label: '1 hour/s' },
  { value: '240', label: '4 hours/s' },
]

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

export function HistoricalReplay({
  choice,
  onChoice,
}: {
  choice: EvaluationChoice
  onChoice: (choice: EvaluationChoice) => void
}) {
  const catalog = useReplayCatalog()
  const stateQuery = useForecastState()
  const dataset = useDataset()
  const { split, horizon } = choice
  const modelChoice = { model: choice.model, scale: choice.scale }
  const [speed, setSpeed] = useState(60)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const indexRef = useRef(0)
  const selectionRef = useRef('')

  const options = useMemo(
    () => sortCatalog((catalog.data?.options ?? []).filter((item) => item.split === split && item.horizon === horizon)),
    [catalog.data, horizon, split],
  )
  const selected =
    options.find((item) => item.model === modelChoice.model && item.scale === modelChoice.scale) ??
    options.find((item) => item.selected) ??
    options[0] ??
    null
  const horizons = useMemo(() => {
    const values = new Set((catalog.data?.options ?? []).filter((item) => item.split === split).map((item) => item.horizon))
    return [1, 15, 30, 60]
      .filter((item) => values.size === 0 || values.has(item))
      .map((item) => ({
        value: String(item),
        label: `${item} min`,
      }))
  }, [catalog.data, split])
  const selectionKey = `${split}|${horizon}|${selected?.model ?? ''}|${selected?.scale ?? ''}`

  const anchor = stateQuery.data
    ? split === 'test'
      ? stateQuery.data.parameter_sets.operational.fit_through
      : stateQuery.data.parameter_sets.validation.fit_through
    : null
  const partition = dataset.data?.partitions.estimation_validation_test
  const seriesEnd = partition ? (split === 'test' ? partition.test.end : partition.validation.end) : null
  const history = useHistoryWindow(anchor ? addMinutes(anchor, -60) : null, seriesEnd)
  const replay = useReplayRecords(
    selected ? { split: selected.split, horizon: selected.horizon, model: selected.model, scale: selected.scale } : null,
  )

  const timeline = useMemo(() => {
    if (!history.data || !anchor) return []
    return history.data.observations
      .map((point) => point.minute)
      .filter((minute) => minute >= anchor && (seriesEnd === null || minute <= seriesEnd))
  }, [anchor, history.data, seriesEnd])

  const last = Math.max(0, timeline.length - 1)
  const safeIndex = timeline.length === 0 ? 0 : Math.min(index, last)
  const cursor = timeline[safeIndex] ?? null

  useEffect(() => {
    if (!playing) indexRef.current = safeIndex
  }, [playing, safeIndex])

  useEffect(() => {
    if (!playing || timeline.length === 0) return
    const key = selectionKey
    selectionRef.current = key
    let leftover = 0
    const id = window.setInterval(() => {
      if (selectionRef.current !== key) return
      leftover += speed * 0.2
      const steps = Math.floor(leftover)
      if (steps <= 0) return
      leftover -= steps
      const next = Math.min(last, indexRef.current + steps)
      indexRef.current = next
      setIndex(next)
      if (next >= last) setPlaying(false)
    }, 200)
    return () => window.clearInterval(id)
  }, [last, playing, selectionKey, speed, timeline.length])

  const cursorMs = cursor ? Date.parse(cursor) : Number.NaN
  const observed = useMemo(
    () => (history.data && Number.isFinite(cursorMs) ? history.data.observations.filter((point) => Date.parse(point.minute) <= cursorMs) : []),
    [cursorMs, history.data],
  )
  const issued = useMemo(
    () => (replay.data && Number.isFinite(cursorMs) ? replay.data.points.filter((point) => Date.parse(point.origin) <= cursorMs) : []),
    [cursorMs, replay.data],
  )
  const revealed = useMemo(
    () => issued.filter((point) => Date.parse(point.target) <= cursorMs),
    [cursorMs, issued],
  )
  const metrics = pathMetrics(revealed)
  const palette = useChartTheme()
  const lines = useMemo(
    () => replayLines(observed, issued, revealed, palette.observed, palette.forecast),
    [issued, observed, palette.forecast, palette.observed, revealed],
  )
  const regionEnd = issued.reduce<string | undefined>((end, point) => (!end || point.target > end ? point.target : end), undefined)
  const current = observed.length > 0 ? observed[observed.length - 1] : null

  function scrub(next: number) {
    indexRef.current = next
    setPlaying(false)
    setIndex(next)
  }

  function restart() {
    indexRef.current = 0
    setIndex(0)
    setPlaying(true)
  }

  function resetPlayback() {
    selectionRef.current = ''
    indexRef.current = 0
    setPlaying(false)
    setIndex(0)
  }

  const failed = catalog.isError || history.isError || replay.isError || stateQuery.isError || dataset.isError
  const loading = !cursor && !failed

  return (
    <div>
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Recorded day</span>
          <SegmentedControl
            label="Recorded day"
            value={split}
            onChange={(value) => {
              onChoice({ ...choice, split: value as 'test' | 'validation' })
              resetPlayback()
            }}
            options={[
              { value: 'test', label: 'Test day' },
              { value: 'validation', label: 'Validation day' },
            ]}
          />
        </div>
        <div className={styles.field}>
          <span>Forecast horizon</span>
          <SegmentedControl
            label="Forecast horizon"
            value={String(horizon)}
            onChange={(value) => {
              onChoice({ ...choice, horizon: Number(value) })
              resetPlayback()
            }}
            options={horizons}
          />
        </div>
        <Select
          id="replay-model"
          label="Forecast record"
          value={selected ? `${selected.model}||${selected.scale}` : ''}
          options={options.map((item) => ({
            value: `${item.model}||${item.scale}`,
            label: modelLabel(item.model, item.scale, item.selected),
          }))}
          onChange={(event) => {
            const [model, scale] = event.target.value.split('||')
            onChoice({ ...choice, model, scale })
            resetPlayback()
          }}
        />
      </div>

      {cursor ? (
        <time className={styles.clock} dateTime={cursor}>
          {formatUtc(cursor, true)}
        </time>
      ) : null}
      <div className={styles.transport}>
        <Button variant="primary" onClick={() => setPlaying(true)} disabled={!cursor || playing || safeIndex >= last}>
          Play
        </Button>
        <Button onClick={() => setPlaying(false)} disabled={!playing}>
          Pause
        </Button>
        <Button onClick={restart} disabled={!cursor}>
          Restart
        </Button>
        <SegmentedControl label="Playback speed" value={String(speed)} onChange={(value) => setSpeed(Number(value))} options={SPEEDS} />
      </div>
      {cursor ? (
        <div className={styles.scrubber}>
          <label htmlFor="replay-scrubber">Historical time</label>
          <input
            id="replay-scrubber"
            type="range"
            min={0}
            max={last}
            step={1}
            value={safeIndex}
            aria-valuetext={formatUtc(cursor, true)}
            onChange={(event) => scrub(Number(event.target.value))}
          />
        </div>
      ) : null}

      {failed ? (
        <ErrorState
          title="The historical replay is unavailable"
          message={messageOf(
            catalog.error ?? dataset.error ?? history.error ?? replay.error ?? stateQuery.error,
            'The saved day could not be loaded.',
          )}
          onRetry={() => {
            void queryClient.invalidateQueries({ queryKey: ['replay-catalog'] })
            void queryClient.invalidateQueries({ queryKey: ['forecast-state'] })
            void dataset.refetch()
            void history.refetch()
            void replay.refetch()
          }}
        />
      ) : null}
      {loading ? (
        <p className={styles.notice} role="status">
          Loading the recorded day and its saved forecasts.
        </p>
      ) : null}

      {cursor && history.data?.resolution.method === 'full_resolution' ? (
        <div className={styles.stage}>
          <div className={styles.chartColumn}>
            <div className={styles.figure}>
              <ul className={styles.legend}>
                <li><i className={styles.observedKey} /> Recorded so far</li>
                <li><i className={styles.forecastKey} /> Forecasts already issued</li>
                <li><i className={styles.periodKey} /> Issued, not yet reached</li>
                <li><i className={styles.cursorKey} /> Playback time</li>
              </ul>
              <AnalyticalChart
                lines={lines}
                mark={{ at: cursor, label: 'Playback time', regionEnd }}
                yTitle="Generated tokens per minute"
                viewKey={selectionKey}
                followKey={playing ? cursor : 'hold'}
                exportName="cloudcast-replay-revealed.csv"
                exportHeaders={['origin_utc', 'target_utc', 'lead_minutes', 'recorded_demand', 'predicted_demand', 'forecast_error']}
                exportRows={revealed.map((point) => [point.origin, point.target, point.lead, point.actual, point.prediction, point.error])}
                emptyLabel="No demand has been revealed at this playback time."
              />
              <p className={styles.caption}>
                The gray line stops at the playback time. Blue points are forecasts whose starting points have already been reached, including targets that are still ahead. Later recorded demand stays off the chart.
              </p>
            </div>
          </div>
          <ReplayReading
            option={selected}
            current={current}
            issued={issued.length}
            revealed={revealed.length}
            metrics={metrics}
            finished={safeIndex >= last && timeline.length > 0}
          />
        </div>
      ) : null}
      {cursor && history.data && history.data.resolution.method !== 'full_resolution' ? (
        <p className={styles.problem} role="alert">
          The recorded day was downsampled, so the replay was not drawn.
        </p>
      ) : null}
    </div>
  )
}

function replayLines(
  observed: SeriesPoint[],
  issued: ReplayPoint[],
  revealed: ReplayPoint[],
  observedColor: string,
  forecastColor: string,
): ChartLine[] {
  const revealedByTarget = new Map(revealed.map((point) => [point.target, point]))
  return [
    {
      name: 'Recorded so far',
      minutes: observed.map((point) => point.minute),
      values: observed.map((point) => point.total_generated_tokens),
      hover: observed.map((point) => {
        const match = revealedByTarget.get(point.minute)
        const lines = [`${formatUtc(point.minute, true)}`, `Recorded demand  ${formatDemand(point.total_generated_tokens)}`]
        if (match) lines.push(`Predicted demand  ${formatDemand(match.prediction)}`)
        return lines.join('<br>')
      }),
      color: observedColor,
      width: 1.6,
    },
    {
      name: 'Forecasts already issued',
      minutes: issued.map((point) => point.target),
      values: issued.map((point) => point.prediction),
      hover: issued.map((point) => {
        const outcome = revealedByTarget.get(point.target)
        const lines = [
          `Target ${formatUtc(point.target, true)}`,
          `Issued at ${formatUtc(point.origin, true)}`,
          `Predicted demand  ${formatDemand(point.prediction)}`,
        ]
        if (outcome?.actual != null) {
          lines.push(`Recorded demand  ${formatDemand(outcome.actual)}`)
          if (outcome.error !== null) lines.push(`Error (recorded − predicted)  ${formatSignedMetric(outcome.error)}`)
        } else {
          lines.push('Recorded outcome not yet reached')
        }
        return lines.join('<br>')
      }),
      color: forecastColor,
      width: 2,
    },
  ]
}

function ReplayReading({
  option,
  current,
  issued,
  revealed,
  metrics,
  finished,
}: {
  option: ReplayCatalogOption | null
  current: SeriesPoint | null
  issued: number
  revealed: number
  metrics: ReturnType<typeof pathMetrics>
  finished: boolean
}) {
  const items = [
    { label: 'Recorded demand', value: current ? formatDemand(current.total_generated_tokens) : '—' },
    { label: 'Forecasts issued', value: formatCount(issued) },
    { label: 'Targets reached', value: formatCount(revealed) },
  ]
  if (metrics) {
    items.push(
      { label: 'MAE', value: formatMetric(metrics.mae) },
      { label: 'RMSE', value: formatMetric(metrics.rmse) },
      { label: 'Mean error', value: formatSignedMetric(metrics.meanError) },
    )
  }
  return (
    <div className={styles.reading}>
      <h2>At this minute</h2>
      {option ? <p className={styles.heroLabel}>{option.horizon}-minute {modelLabel(option.model, option.scale, option.selected)}</p> : null}
      <StatList items={items} />
      <p className={styles.note}>
        {metrics
          ? `Errors use only the ${formatCount(metrics.count)} targets whose minutes have been reached.${finished ? ' Playback is at the end of this recorded day.' : ''}`
          : 'No forecast target has been reached, so there is no error to score.'}
        {' '}Published scores for the full evaluation stay on Rolling Backtest.
      </p>
    </div>
  )
}
