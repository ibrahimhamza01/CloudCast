import { useMemo } from 'react'

import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { useComparison, useOverview, useReplayCatalog, useReplayRecords } from '../../services/queries.ts'
import type { OverviewResponse, ReplayCatalogOption, ReplayPoint } from '../../types/api.ts'
import { formatUnsignedPercent } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { AnalyticalChart, type ChartLine } from './AnalyticalChart.tsx'
import {
  baselinePhrase,
  formatCount,
  formatDemand,
  formatMetric,
  formatSignedMetric,
  forecastFileName,
  matchingMetricRow,
  modelLabel,
  sortCatalog,
  type EvaluationChoice,
} from './forecastLogic.ts'
import { StatList } from './StatList.tsx'
import styles from './ForecastLab.module.css'

const HORIZON_LABELS = [
  { value: '1', label: '1 minute' },
  { value: '15', label: '15 minutes' },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '60 minutes' },
]

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

export function RollingBacktest({
  choice,
  onChoice,
}: {
  choice: EvaluationChoice
  onChoice: (choice: EvaluationChoice) => void
}) {
  const catalog = useReplayCatalog()
  const overview = useOverview()
  const { split, horizon } = choice
  const modelChoice = { model: choice.model, scale: choice.scale }

  const options = useMemo(
    () => sortCatalog((catalog.data?.options ?? []).filter((item) => item.split === split && item.horizon === horizon)),
    [catalog.data, horizon, split],
  )
  const horizons = useMemo(() => {
    const values = new Set((catalog.data?.options ?? []).filter((item) => item.split === split).map((item) => item.horizon))
    return HORIZON_LABELS.filter((item) => values.size === 0 || values.has(Number(item.value)))
  }, [catalog.data, split])
  const selected =
    options.find((item) => item.model === modelChoice.model && item.scale === modelChoice.scale) ??
    options.find((item) => item.selected) ??
    options[0] ??
    null

  const replay = useReplayRecords(
    selected ? { split: selected.split, horizon: selected.horizon, model: selected.model, scale: selected.scale } : null,
  )
  const comparison = useComparison(selected?.protocol ?? null, selected?.horizon ?? null)
  const palette = useChartTheme()
  const lines = useMemo(
    () => (replay.data ? endpointLines(replay.data.points, palette.observed, palette.forecast) : []),
    [palette.forecast, palette.observed, replay.data],
  )

  const metricSource = split === 'test' ? 'h_step_predictions/test_metrics.csv' : 'forecast_function/validation_metrics.csv'
  const metricRow = selected
    ? matchingMetricRow(comparison.data?.rows ?? [], selected.model, selected.scale, metricSource)
    : null
  const reference = selected?.selected && split === 'test' ? rollingReference(overview.data, horizon) : undefined

  return (
    <div>
      <div className={styles.controls}>
        <div className={styles.field}>
          <span id="backtest-period-label">Evaluation period</span>
          <SegmentedControl
            label="Evaluation period"
            value={split}
            onChange={(value) => onChoice({ ...choice, split: value as 'test' | 'validation' })}
            options={[
              { value: 'test', label: 'Test day' },
              { value: 'validation', label: 'Validation day' },
            ]}
          />
        </div>
        <div className={styles.field}>
          <span id="backtest-horizon-label">Evaluation horizon</span>
          <SegmentedControl
            label="Evaluation horizon"
            value={String(horizon)}
            onChange={(value) => onChoice({ ...choice, horizon: Number(value) })}
            options={horizons.length > 0 ? horizons : HORIZON_LABELS}
          />
        </div>
        <Select
          id="backtest-model"
          label="Model"
          value={selected ? `${selected.model}||${selected.scale}` : ''}
          options={options.map((item) => ({
            value: `${item.model}||${item.scale}`,
            label: modelLabel(item.model, item.scale, item.selected),
          }))}
          onChange={(event) => {
            const [model, scale] = event.target.value.split('||')
            onChoice({ ...choice, model, scale })
          }}
        />
      </div>
      <p className={styles.note}>
        {split === 'test'
          ? 'Test day is 16 May 2024. These forecasts use the operational coefficients and were not used to choose the model.'
          : 'Validation day is 15 May 2024. The model was selected from the 15-minute validation comparison. Other horizons on this day are not a new selection.'}
      </p>

      {catalog.isError ? (
        <ErrorState
          title="The saved forecast list is unavailable"
          message={messageOf(catalog.error, 'The rolling forecast catalog could not be loaded.')}
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['replay-catalog'] })}
        />
      ) : null}
      {replay.isError ? (
        <ErrorState
          title="The rolling forecasts are unavailable"
          message={messageOf(replay.error, 'The saved rolling forecasts could not be loaded.')}
          onRetry={() => void replay.refetch()}
        />
      ) : null}
      {catalog.isPending || replay.isLoading ? (
        <p className={styles.notice} role="status">
          Loading the saved rolling forecasts.
        </p>
      ) : null}
      {comparison.data && selected && !metricRow && !comparison.isPending && !comparison.isError ? (
        <p className={styles.notice}>The official score for this saved forecast is not in the published table for this protocol.</p>
      ) : null}

      {replay.data && selected ? (
        <div className={styles.stage}>
          <div className={styles.chartColumn}>
            <div className={styles.figure}>
              <ul className={styles.legend}>
                <li><i className={styles.observedKey} /> Recorded demand</li>
                <li><i className={styles.forecastKey} /> Predicted demand</li>
              </ul>
              <AnalyticalChart
                lines={lines}
                yTitle="Generated tokens per minute"
                viewKey={`${selected.split}|${selected.horizon}|${selected.model}|${selected.scale}`}
                exportName={forecastFileName(selected.split, selected.horizon, `backtest-${selected.scale}`)}
                exportHeaders={['origin_utc', 'target_utc', 'lead_minutes', 'recorded_demand', 'predicted_demand', 'forecast_error']}
                exportRows={replay.data.points.map((point) => [
                  point.origin,
                  point.target,
                  point.lead,
                  point.actual,
                  point.prediction,
                  point.error,
                ])}
                emptyLabel="This selection has no forecast rows to draw."
              />
              <p className={styles.caption}>
                Each point is the {selected.horizon}-minute forecast from its own starting point, drawn at the target minute. The lines are not one multi-step path from a single starting point.
              </p>
            </div>
          </div>
          <BacktestReading
            option={selected}
            evaluated={metricRow?.n ?? replay.data.n}
            firstOrigin={replay.data.points[0]?.origin}
            metrics={metricRow?.metrics}
            metricsPending={comparison.isPending}
            metricsError={comparison.isError ? messageOf(comparison.error, 'The official scores could not be loaded.') : null}
            onRetry={() => void comparison.refetch()}
            reference={reference}
            selection={
              split === 'validation' && horizon === 15 && selected.selected ? overview.data?.selection ?? null : null
            }
          />
        </div>
      ) : null}
    </div>
  )
}

function rollingReference(overview: OverviewResponse | undefined, horizon: number) {
  return overview?.test_performance?.reference_comparisons.find((item) => item.mode === 'rolling' && item.horizon === horizon)
}

function endpointLines(points: ReplayPoint[], observed: string, forecast: string): ChartLine[] {
  const recorded = points.filter((point) => point.actual !== null && Number.isFinite(point.actual))
  const predicted = points.filter((point) => Number.isFinite(point.prediction))
  return [
    {
      name: 'Recorded demand',
      minutes: recorded.map((point) => point.target),
      values: recorded.map((point) => point.actual as number),
      hover: recorded.map((point) => pointHover(point)),
      color: observed,
      width: 1.6,
    },
    {
      name: 'Predicted demand',
      minutes: predicted.map((point) => point.target),
      values: predicted.map((point) => point.prediction),
      hover: predicted.map((point) => pointHover(point)),
      color: forecast,
      width: 1.8,
    },
  ]
}

function pointHover(point: ReplayPoint): string {
  const lines = [
    `Target ${formatUtc(point.target, true)}`,
    `Starting point ${formatUtc(point.origin, true)}`,
    `Predicted demand  ${formatDemand(point.prediction)}`,
  ]
  if (point.actual !== null) lines.push(`Recorded demand  ${formatDemand(point.actual)}`)
  if (point.error !== null) lines.push(`Error (recorded − predicted)  ${formatSignedMetric(point.error)}`)
  return lines.join('<br>')
}

function BacktestReading({
  option,
  evaluated,
  firstOrigin,
  metrics,
  metricsPending,
  metricsError,
  onRetry,
  reference,
  selection,
}: {
  option: ReplayCatalogOption
  evaluated: number | null
  firstOrigin: string | undefined
  metrics: { MAE: number | null; RMSE: number | null; sMAPE: number | null; Bias: number | null } | undefined
  metricsPending: boolean
  metricsError: string | null
  onRetry: () => void
  reference: { baseline: string; baseline_rmse: number; sarima_rmse: number; improvement_percent: number } | undefined
  selection: OverviewResponse['selection']
}) {
  const name = modelLabel(option.model, option.scale, option.selected)
  const items = [
    { label: 'RMSE', value: metrics?.RMSE == null ? '—' : formatMetric(metrics.RMSE), hint: 'Root mean squared error across the separate rolling forecasts. Larger misses count more than they do in MAE.' },
    { label: 'MAE', value: metrics?.MAE == null ? '—' : formatMetric(metrics.MAE), hint: 'Mean absolute error: the average of |recorded − predicted|.' },
    { label: 'sMAPE', value: metrics?.sMAPE == null ? '—' : `${formatMetric(metrics.sMAPE)}%`, hint: 'Symmetric MAPE from the research definition. A zero denominator contributes 0 and stays in the average.' },
    { label: 'Bias', value: metrics?.Bias == null ? '—' : formatSignedMetric(metrics.Bias), hint: 'Mean error, recorded minus predicted. Positive means the forecasts were lower than recorded demand.' },
    { label: 'Forecasts', value: evaluated == null ? '—' : formatCount(evaluated), hint: 'Number of separate starting points in this official score.' },
    { label: 'Horizon', value: `${option.horizon} min` },
  ]
  if (reference) {
    items.push({
      label: 'Versus reference',
      value: `${formatUnsignedPercent(reference.improvement_percent)} ${reference.improvement_percent >= 0 ? 'lower RMSE' : 'higher RMSE'}`,
      hint: `Relative to ${baselinePhrase(reference.baseline)}. Positive improvement means a lower RMSE than that reference.`,
    })
  }
  return (
    <div className={styles.reading}>
      <h2>{name}</h2>
      {metricsError ? <ErrorState title="The official scores are unavailable" message={metricsError} onRetry={onRetry} /> : null}
      {metricsPending && !metrics ? <p className={styles.notice} role="status">Loading the official scores.</p> : null}
      {metrics ? <StatList items={items} /> : null}
      {reference ? (
        <CompareBars
          modelLabel="This model"
          modelValue={reference.sarima_rmse}
          referenceLabel={reference.baseline}
          referenceValue={reference.baseline_rmse}
        />
      ) : null}
      <p className={styles.note}>
        Official rolling-origin scores, not the error of one forecast path.
        {firstOrigin ? ` The first starting point is ${formatUtc(firstOrigin, true)}.` : ''}
        {reference && reference.improvement_percent < 0 ? ' The model does not beat this reference.' : ''}
        {reference && reference.improvement_percent >= 0 && reference.improvement_percent < 5 ? ' The improvement over the reference is modest.' : ''}
        {selection
          ? ` Model selection used the 15-minute validation comparison: RMSE was ${formatUnsignedPercent(selection.validation_improvement_percent)} ${selection.validation_improvement_percent >= 0 ? 'lower' : 'higher'} than ${baselinePhrase(selection.validation_baseline)}. That is not a test-day result.`
          : ''}
        {!option.selected ? ' Showing another saved forecast does not reselect the study’s model.' : ''}
      </p>
    </div>
  )
}

function CompareBars({
  modelLabel,
  modelValue,
  referenceLabel,
  referenceValue,
}: {
  modelLabel: string
  modelValue: number
  referenceLabel: string
  referenceValue: number
}) {
  const scale = Math.max(modelValue, referenceValue, 1)
  return (
    <div className={styles.bars}>
      <Bar label={modelLabel} value={modelValue} width={(modelValue / scale) * 100} tone="model" />
      <Bar label={referenceLabel} value={referenceValue} width={(referenceValue / scale) * 100} tone="reference" />
    </div>
  )
}

function Bar({ label, value, width, tone }: { label: string; value: number; width: number; tone: 'model' | 'reference' }) {
  return (
    <div className={styles.barRow}>
      <span>{label}</span>
      <span className={styles.track}>
        <span className={tone === 'model' ? styles.fillModel : styles.fillReference} style={{ width: `${width}%` }} />
      </span>
      <span>{formatMetric(value)}</span>
    </div>
  )
}
