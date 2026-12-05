import { useMemo, type CSSProperties } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { ApiError } from '../../services/api.ts'
import { useDatasetStatistics } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { DatasetResponse, DatasetStatisticsResponse, WorkloadRecord, WorkloadVariable } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { formatSpan, formatUtc } from '../../utils/time.ts'
import { formatCorrelation, periodFileName } from './explorerFormat.ts'
import type { Period } from './periods.ts'
import { GROUPED_VARIABLES, variableInfo } from './variables.ts'
import styles from './DataExplorer.module.css'

export type Pair = [WorkloadVariable, WorkloadVariable]

type RelationshipsTabProps = {
  dataset: DatasetResponse
  records: WorkloadRecord[]
  period: Period
  pair: Pair
  onPair: (pair: Pair) => void
}

function lookup(body: DatasetStatisticsResponse, left: WorkloadVariable, right: WorkloadVariable): number | null {
  const columns = body.correlation.columns
  const row = columns.indexOf(left)
  const col = columns.indexOf(right)
  if (row < 0 || col < 0) return null
  return body.correlation.matrix[row][col]
}

export function RelationshipsTab({ dataset, records, period, pair, onPair }: RelationshipsTabProps) {
  const selected = useDatasetStatistics(period.start, period.end)
  const full = useDatasetStatistics(dataset.range.start, dataset.range.end)
  const error = selected.error ?? full.error

  if (error) {
    return (
      <ErrorState
        title="The correlations are unavailable"
        message={error instanceof ApiError ? error.message : 'The correlation request failed.'}
        onRetry={() => {
          void selected.refetch()
          void full.refetch()
        }}
      />
    )
  }
  if (!selected.data || !full.data) {
    return <p className={styles.notice} role="status">Calculating correlations for the selected period.</p>
  }

  const body = selected.data
  const filtered = body.sample.kind === 'filtered'

  return (
    <div className={styles.sections}>
      <section aria-labelledby="matrix-title">
        <div className={styles.sectionHead}>
          <h2 id="matrix-title">Pearson correlation between workload variables</h2>
          <p>
            {filtered
              ? `Selected period, ${formatSpan(body.sample.start ?? period.start, body.sample.end ?? period.end)}: ${formatCount(body.sample.observations)} one-minute observations. This is a new calculation; the published research matrix uses the full dataset.`
              : `Full dataset: all ${formatCount(body.sample.observations)} one-minute observations. This is the same calculation as the published research matrix.`}
          </p>
        </div>
        <CorrelationMatrix body={body} pair={pair} onPair={onPair} />
      </section>
      <section aria-labelledby="pair-title" className={styles.stage}>
        <PairScatter records={records} pair={pair} period={period} />
        <PairReading pair={pair} selected={body} full={full.data} filtered={filtered} />
      </section>
    </div>
  )
}

function cellStyle(value: number | null): CSSProperties {
  if (value === null) return {}
  const strength = Math.round(Math.abs(value) * 100)
  return {
    '--heat': `${strength}%`,
    '--heat-color': value < 0 ? 'var(--scale-negative)' : 'var(--scale-high)',
    color: Math.abs(value) > 0.6 ? 'var(--scale-ink-strong)' : 'var(--text)',
  } as CSSProperties
}

function CorrelationMatrix({ body, pair, onPair }: { body: DatasetStatisticsResponse; pair: Pair; onPair: (pair: Pair) => void }) {
  const isSelected = (left: WorkloadVariable, right: WorkloadVariable) =>
    (pair[0] === left && pair[1] === right) || (pair[0] === right && pair[1] === left)

  return (
    <div className={styles.matrixPanel}>
      <div className={styles.heatScroll} tabIndex={0} role="region" aria-label="Correlation matrix, scrollable">
        <table className={styles.matrix}>
          <caption className="srOnly">
            Pearson correlation coefficients. Select a cell to plot that pair of variables.
          </caption>
          <thead>
            <tr>
              <th scope="col" className={styles.heatCorner}>
                <span className="srOnly">Variable</span>
              </th>
              {GROUPED_VARIABLES.map((item) => (
                <th key={item.id} scope="col" title={item.id}>
                  {item.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {GROUPED_VARIABLES.map((row) => (
              <tr key={row.id}>
                <th scope="row" title={row.id}>{row.label}</th>
                {GROUPED_VARIABLES.map((col) => {
                  const value = lookup(body, row.id, col.id)
                  const name = `${row.label} with ${col.label}`
                  if (value === null) {
                    return (
                      <td key={col.id} className={styles.matrixEmpty} aria-label={`${name}: undefined, a variable is constant or there are too few observations`}>
                        n/a
                      </td>
                    )
                  }
                  const text = formatCorrelation(value)
                  if (row.id === col.id) {
                    return (
                      <td key={col.id} className={styles.matrixCell} style={cellStyle(value)} aria-label={`${name}: ${text}`}>
                        <span className={styles.matrixStatic}>{text}</span>
                      </td>
                    )
                  }
                  return (
                    <td key={col.id} className={styles.matrixCell} style={cellStyle(value)}>
                      <button
                        type="button"
                        aria-pressed={isSelected(row.id, col.id)}
                        aria-label={`${name}: r = ${text}. Plot this pair.`}
                        title={`${name}: r = ${formatCorrelation(value, true)}`}
                        onClick={() => onPair([col.id, row.id])}
                      >
                        {text}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.scaleLegend}>
        <span className={styles.scaleLabel}>−1</span>
        <span className={styles.divergingBar} aria-hidden="true" />
        <span className={styles.scaleLabel}>+1</span>
        <span className={styles.muted}>Pearson r, color centered at 0. n/a means undefined.</span>
      </div>
    </div>
  )
}

function PairScatter({ records, pair, period }: { records: WorkloadRecord[]; pair: Pair; period: Period }) {
  const palette = useChartTheme()
  const [xName, yName] = pair
  const xInfo = variableInfo(xName)
  const yInfo = variableInfo(yName)

  const data = useMemo(() => {
    if (records.length === 0) return []
    return [
      {
        type: 'scatter',
        mode: 'markers',
        name: `${yInfo.label} against ${xInfo.label}`,
        x: records.map((row) => row[xName]),
        y: records.map((row) => row[yName]),
        customdata: records.map((row) => formatUtc(row.minute, true)),
        hovertemplate: `%{customdata}<br>${xInfo.label}  %{x:,.0f}<br>${yInfo.label}  %{y:,.0f}<extra></extra>`,
        marker: { color: palette.series[0], size: records.length > 2000 ? 3 : 5, opacity: records.length > 2000 ? 0.35 : 0.6 },
      },
    ]
  }, [palette.series, records, xInfo.label, xName, yInfo.label, yName])

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      showlegend: false,
      margin: { l: 72, r: 12, t: 12, b: 56 },
      xaxis: { ...base.xaxis, showgrid: true, gridcolor: palette.grid, title: { text: `${xInfo.label} (${xInfo.unit})`, font: base.font }, tickformat: '~s' },
      yaxis: { ...base.yaxis, title: { text: `${yInfo.label} (${yInfo.unit})`, font: base.font }, tickformat: '~s' },
    }
  }, [palette, xInfo, yInfo])

  return (
    <div className={styles.figure}>
      <h2 id="pair-title" className={styles.figureTitle}>
        {yInfo.label} against {xInfo.label}
      </h2>
      <InteractiveChart
        data={data}
        layout={layout}
        viewKey={`${period.start}|${period.end}|${xName}|${yName}|${palette.canvas}`}
        exportCsv={{
          fileName: periodFileName(`${xName}-vs-${yName}`, period),
          headers: ['minute_utc', xName, yName],
          rows: () => records.map((row) => [row.minute, row[xName], row[yName]]),
          available: records.length > 0,
        }}
        height={400}
        emptyLabel="No observations fall in the selected period."
      />
      <p className={styles.caption}>
        Each point is one recorded minute in the same period as the matrix ({formatCount(records.length)} minutes). Axis ticks use k for thousands and M for millions.
      </p>
    </div>
  )
}

function PairReading({
  pair,
  selected,
  full,
  filtered,
}: {
  pair: Pair
  selected: DatasetStatisticsResponse
  full: DatasetStatisticsResponse
  filtered: boolean
}) {
  const [xName, yName] = pair
  const value = lookup(selected, xName, yName)
  const reference = lookup(full, xName, yName)
  const xInfo = variableInfo(xName)
  const yInfo = variableInfo(yName)
  const related = structuralNote(xName, yName)

  return (
    <aside className={styles.reading} aria-label="Selected pair">
      <p className={styles.heroLabel}>Pearson r, {filtered ? 'selected period' : 'full dataset'}</p>
      <p className={styles.hero}>{value === null ? 'Undefined' : formatCorrelation(value, true)}</p>
      <dl className={styles.facts}>
        <div>
          <dt>Observations</dt>
          <dd>{formatCount(selected.sample.observations)} minutes</dd>
        </div>
        {filtered ? (
          <div>
            <dt>Full dataset, for reference</dt>
            <dd>{reference === null ? 'Undefined' : formatCorrelation(reference, true)} from {formatCount(full.sample.observations)} minutes</dd>
          </div>
        ) : null}
        <div>
          <dt>Variables</dt>
          <dd>
            <code className={styles.identifier}>{xInfo.id}</code> and <code className={styles.identifier}>{yInfo.id}</code>
          </dd>
        </div>
      </dl>
      {value === null ? (
        <p className={styles.note}>The coefficient is undefined because a variable does not vary in this period, or there are fewer than two observations.</p>
      ) : null}
      {related ? <p className={styles.note}>{related}</p> : null}
      <p className={styles.note}>
        Pearson r measures how closely two same-minute series follow a straight-line relationship, from −1 to +1. It does not show that one causes the other, or that one would help forecast the other.
      </p>
    </aside>
  )
}

function structuralNote(left: WorkloadVariable, right: WorkloadVariable): string | null {
  const parts: Record<string, WorkloadVariable[]> = {
    total_request_count: ['code_request_count', 'conversation_request_count'],
    total_context_tokens: ['code_context_tokens', 'conversation_context_tokens'],
    total_generated_tokens: ['code_generated_tokens', 'conversation_generated_tokens'],
    total_tokens: ['total_context_tokens', 'total_generated_tokens', 'code_context_tokens', 'conversation_context_tokens', 'code_generated_tokens', 'conversation_generated_tokens'],
  }
  const linked = parts[left]?.includes(right) || parts[right]?.includes(left)
  if (!linked) return null
  const aggregate = parts[left]?.includes(right) ? variableInfo(left) : variableInfo(right)
  const component = aggregate.id === left ? variableInfo(right) : variableInfo(left)
  return `${aggregate.label} is a sum that includes ${component.label} as one of its parts, so part of this correlation holds by construction.`
}
