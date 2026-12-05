import { useMemo } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { Hint } from '../../components/ui/Tooltip.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { useDatasetStatistics } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { DatasetResponse, WindowStatistics, WorkloadRecord, WorkloadVariable } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { formatSpan, formatUtc, toPlotDate } from '../../utils/time.ts'
import { formatFixed, formatValue, periodFileName } from './explorerFormat.ts'
import { daySpan, isoMinute, type Period } from './periods.ts'
import { MEASURES, serviceName, serviceSiblings, variableInfo } from './variables.ts'
import styles from './DataExplorer.module.css'

type WorkloadTabProps = {
  dataset: DatasetResponse
  records: WorkloadRecord[]
  variable: WorkloadVariable
  period: Period
  compare: boolean
  onCompare: (value: boolean) => void
  partitions: boolean
  onPartitions: (value: boolean) => void
}

function timeAxis(start: string, end: string): Record<string, unknown> {
  const span = Date.parse(end) - Date.parse(start)
  if (span <= 6 * 60 * 60 * 1000) return { tickformat: '%H:%M' }
  if (span <= 36 * 60 * 60 * 1000) return { tickformat: '%H:%M\n%d %b' }
  return { tickformat: '%d %b', dtick: 24 * 60 * 60 * 1000, tick0: toPlotDate(start.slice(0, 10) + 'T00:00:00Z'), ticklabelmode: 'period' }
}

export function WorkloadTab({ dataset, records, variable, period, compare, onCompare, partitions, onPartitions }: WorkloadTabProps) {
  const palette = useChartTheme()
  const info = variableInfo(variable)
  const comparable = serviceSiblings(variable).length > 1
  const shown = useMemo(() => {
    const siblings = serviceSiblings(variable)
    return compare && siblings.length > 1 ? siblings : [variable]
  }, [compare, variable])
  const unit = MEASURES.find((item) => item.value === info.measure)!.unit
  const axisTitle = unit.charAt(0).toUpperCase() + unit.slice(1)

  const times = useMemo(() => records.map((row) => toPlotDate(row.minute)), [records])
  const hoverTimes = useMemo(() => records.map((row) => formatUtc(row.minute, true)), [records])

  const lines = useMemo(() => {
    const colors: Record<string, string> = {
      all: palette.observed,
      conversation: palette.series[0],
      code: palette.series[3],
    }
    return shown.map((name) => {
      const item = variableInfo(name)
      return {
        name,
        label: shown.length > 1 ? serviceName(item.service) : item.label,
        color: colors[item.service],
        width: shown.length > 1 && item.service !== 'all' ? 1.1 : 1.4,
      }
    })
  }, [palette, shown])

  const data = useMemo(() => {
    if (records.length === 0) return []
    return lines.map((line) => ({
      type: 'scatter',
      mode: records.length < 2 ? 'markers' : 'lines',
      name: line.label,
      x: times,
      y: records.map((row) => row[line.name]),
      customdata: hoverTimes,
      hovertemplate: `%{customdata}<br>${line.label}  %{y:,.0f} ${unit}<extra></extra>`,
      line: { color: line.color, width: line.width },
      marker: { color: line.color, size: 6 },
    }))
  }, [hoverTimes, lines, records, times, unit])

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    const shapes: object[] = []
    const annotations: object[] = []
    if (partitions) {
      const parts = dataset.partitions.estimation_validation_test
      const bands = [
        { window: parts.initial_estimation, name: 'Initial estimation', fill: palette.partitions.estimation },
        { window: parts.validation, name: 'Validation', fill: palette.partitions.validation },
        { window: parts.test, name: 'Testing', fill: palette.partitions.test },
      ]
      for (const band of bands) {
        if (band.window.end < period.start || band.window.start > period.end) continue
        const start = band.window.start < period.start ? period.start : band.window.start
        const endMinute = band.window.end > period.end ? period.end : band.window.end
        const end = isoMinute(Date.parse(endMinute) + 60_000)
        shapes.push({
          type: 'rect', xref: 'x', yref: 'paper', x0: toPlotDate(start), x1: toPlotDate(end), y0: 0, y1: 1,
          fillcolor: band.fill, opacity: palette.partitionOpacity, line: { width: 0 }, layer: 'below',
        })
        shapes.push({
          type: 'line', xref: 'x', yref: 'paper', x0: toPlotDate(start), x1: toPlotDate(start), y0: 0, y1: 1,
          line: { color: palette.grid, width: 1 },
        })
        annotations.push({
          x: toPlotDate(start), y: 1, xref: 'x', yref: 'paper', xanchor: 'left', yanchor: 'bottom', xshift: 4,
          text: `${band.name} · ${daySpan(dataset, band.window.start, band.window.end)}`,
          showarrow: false, font: { family: base.font.family, size: 11, color: palette.muted },
        })
      }
    }
    return {
      ...base,
      showlegend: false,
      margin: { l: 72, r: 12, t: partitions ? 28 : 12, b: 48 },
      shapes,
      annotations,
      xaxis: {
        ...base.xaxis,
        title: { text: 'Time (UTC)', font: base.font },
        ...timeAxis(period.start, period.end),
      },
      yaxis: { ...base.yaxis, title: { text: axisTitle, font: base.font }, tickformat: ',.0f' },
    }
  }, [axisTitle, dataset, palette, partitions, period.end, period.start])

  const exportCsv = {
    fileName: periodFileName(shown.length > 1 ? `${info.measure}-by-service` : variable, period),
    headers: ['minute_utc', ...shown],
    rows: () => records.map((row) => [row.minute, ...shown.map((name) => row[name])]),
    available: records.length > 0,
  }

  return (
    <div className={styles.stage}>
      <div className={styles.figure}>
        <ul className={styles.legend}>
          {lines.map((line) => (
            <li key={line.name}>
              <i className={styles.lineKey} style={{ background: line.color }} aria-hidden="true" />
              {line.label}
            </li>
          ))}
          {partitions ? (
            <li>
              <i className={`${styles.bandKey} ${styles.keyEstimation}`} aria-hidden="true" />
              Study partitions
            </li>
          ) : null}
        </ul>
        <InteractiveChart
          data={data}
          layout={layout}
          viewKey={`${period.start}|${period.end}|${shown.join(',')}|${partitions}|${palette.canvas}`}
          exportCsv={exportCsv}
          height={460}
          emptyLabel="No observations fall in the selected period."
          toolbar={
            <>
              <label className={styles.check} title={comparable ? undefined : 'Total tokens are not recorded per service.'}>
                <input type="checkbox" checked={compare && comparable} disabled={!comparable} onChange={(event) => onCompare(event.target.checked)} />
                Compare services
              </label>
              <label className={styles.check}>
                <input type="checkbox" checked={partitions} onChange={(event) => onPartitions(event.target.checked)} />
                Show study partitions
              </label>
            </>
          }
        />
        <p className={styles.caption}>
          Every recorded minute in the period is drawn at full resolution ({formatCount(records.length)} points per line). Values are {unit}, timestamps are UTC.
          {shown.length > 1 ? ' All services is the sum of conversation and code completion, so it always lies on or above both.' : ''}
          {compare && !comparable ? ' Total tokens are recorded only for all services combined, so there is nothing to compare.' : ''}
        </p>
        {partitions ? <PartitionKey dataset={dataset} /> : null}
      </div>
      <StatisticsPanel dataset={dataset} variable={variable} period={period} compared={shown.length > 1} />
    </div>
  )
}

function PartitionKey({ dataset }: { dataset: DatasetResponse }) {
  const parts = dataset.partitions.estimation_validation_test
  const rows = [
    { key: styles.keyEstimation, name: 'Initial estimation', window: parts.initial_estimation, use: 'Model parameters were first estimated here.' },
    { key: styles.keyValidation, name: 'Validation', window: parts.validation, use: 'Candidate models were compared here.' },
    { key: styles.keyTest, name: 'Testing', window: parts.test, use: 'Held out to score the selected model.' },
  ]
  return (
    <div className={styles.partitionKey}>
      <ul>
        {rows.map((row) => (
          <li key={row.name}>
            <i className={row.key} aria-hidden="true" />
            <span className={styles.effectiveStrong}>{row.name}</span>
            <span>{daySpan(dataset, row.window.start, row.window.end)} · {formatCount(row.window.observations)} minutes</span>
            <span className={styles.muted}>{row.use}</span>
          </li>
        ))}
      </ul>
      <p>
        The final operational model was refitted on {daySpan(dataset, parts.final_training_refit.start, parts.final_training_refit.end)} ({formatCount(parts.final_training_refit.observations)} minutes). These are chronological partitions of the historical study, not live operating phases.
      </p>
    </div>
  )
}

type StatRow = { label: string; key: keyof WindowStatistics; hint?: string; format?: (value: number) => string }

const MAIN_ROWS: StatRow[] = [
  { label: 'Observations', key: 'count', format: formatCount },
  { label: 'Mean', key: 'mean', format: formatFixed },
  { label: 'Standard deviation', key: 'std', hint: 'Sample standard deviation, n − 1 denominator.', format: formatFixed },
  { label: 'Minimum', key: 'min' },
  { label: 'Median', key: 'p50' },
  { label: 'Maximum', key: 'max' },
]

const DETAIL_ROWS: StatRow[] = [
  { label: 'Variance', key: 'variance', hint: 'Sample variance, n − 1 denominator.', format: formatFixed },
  { label: 'First quartile', key: 'p25', hint: '25th percentile, linear interpolation.' },
  { label: 'Third quartile', key: 'p75', hint: '75th percentile, linear interpolation.' },
  { label: 'Interquartile range', key: 'iqr' },
  { label: 'Range', key: 'range', hint: 'Maximum minus minimum.' },
  { label: 'Sum over the period', key: 'sum', hint: 'Total accumulated across all minutes, not a per-minute value.' },
  { label: 'Coefficient of variation', key: 'cv', hint: 'Standard deviation divided by the mean.', format: (value) => `${formatFixed(value * 100)}%` },
]

function StatisticsPanel({ dataset, variable, period, compared }: { dataset: DatasetResponse; variable: WorkloadVariable; period: Period; compared: boolean }) {
  const info = variableInfo(variable)
  const selected = useDatasetStatistics(period.start, period.end)
  const full = useDatasetStatistics(dataset.range.start, dataset.range.end)
  const filtered = selected.data?.sample.kind === 'filtered'
  const error = selected.error ?? full.error

  return (
    <aside className={styles.reading} aria-labelledby="workload-stats-title">
      <h2 id="workload-stats-title">Summary statistics</h2>
      <p className={styles.readingSub}>
        {info.label}, {info.unit}
      </p>
      {error ? (
        <ErrorState
          title="The statistics are unavailable"
          message={error instanceof ApiError ? error.message : 'The statistics request failed.'}
          onRetry={() => {
            void selected.refetch()
            void full.refetch()
          }}
        />
      ) : null}
      {!error && (selected.isPending || full.isPending) ? (
        <p className={styles.notice} role="status">Calculating statistics for the selected period.</p>
      ) : null}
      {selected.data && full.data ? (
        <>
          <StatTable rows={MAIN_ROWS} selected={selected.data.statistics[variable]} full={filtered ? full.data.statistics[variable] : null} />
          <DisclosureGroup>
            <Disclosure title="Detailed statistics">
              <StatTable rows={DETAIL_ROWS} selected={selected.data.statistics[variable]} full={filtered ? full.data.statistics[variable] : null} />
            </Disclosure>
          </DisclosureGroup>
          <p className={styles.note}>
            {filtered
              ? `Selected period: ${formatSpan(selected.data.sample.start ?? period.start, selected.data.sample.end ?? period.end)}. These are new calculations on the ${formatCount(selected.data.sample.observations)} minutes in the period; the published research reports the full-dataset column.`
              : `Full dataset: all ${formatCount(selected.data.sample.observations)} recorded minutes. These match the published dataset description.`}
            {' '}Standard deviation and variance use n − 1; quartiles use linear interpolation.
            {compared ? ` Only ${info.label.toLowerCase()} is summarized; the other compared lines are not.` : ''}
          </p>
        </>
      ) : null}
    </aside>
  )
}

function StatTable({ rows, selected, full }: { rows: StatRow[]; selected: WindowStatistics; full: WindowStatistics | null }) {
  return (
    <table className={styles.statTable}>
      <thead>
        <tr>
          <th scope="col"><span className="srOnly">Statistic</span></th>
          <th scope="col" className={styles.num}>{full ? 'Selected period' : 'Full dataset'}</th>
          {full ? <th scope="col" className={styles.num}>Full dataset</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <th scope="row">
              {row.hint ? (
                <Hint content={row.hint}>
                  <button type="button" className={styles.term}>{row.label}</button>
                </Hint>
              ) : (
                row.label
              )}
            </th>
            <StatCell value={selected[row.key]} format={row.format} count={selected.count} />
            {full ? <StatCell value={full[row.key]} format={row.format} count={full.count} /> : null}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function StatCell({ value, format, count }: { value: number | null; format?: (value: number) => string; count: number }) {
  if (value === null) {
    return (
      <td className={`${styles.num} ${styles.muted}`} title={count < 2 ? 'Needs at least two observations.' : 'Not defined for this selection.'}>
        Not defined
      </td>
    )
  }
  return (
    <td className={styles.num} title={String(value)}>
      {(format ?? formatValue)(value)}
    </td>
  )
}
