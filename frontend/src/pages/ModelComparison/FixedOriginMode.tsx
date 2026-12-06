import { useMemo } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { minuteAxis, minuteIso } from '../../components/research/charts.ts'
import { DataTable } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import styles from '../../components/research/Research.module.css'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useComparison, useFixedOrigin } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { FixedOriginResponse } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { ComparisonTable } from './ComparisonTable.tsx'
import { relative } from './performance.ts'

export function FixedOriginMode() {
  const query = useFixedOrigin()
  return (
    <QueryView query={query} label="Loading the fixed-origin test" title="Fixed-origin results are unavailable">
      {(data) => <FixedOrigin data={data} />}
    </QueryView>
  )
}

function FixedOrigin({ data }: { data: FixedOriginResponse }) {
  const comparison = useComparison('fixed_origin_test', data.steps)
  const reference = comparison.data?.reference
  const rows = comparison.data?.rows ?? []
  const holtWinters = rows.find((row) => row.family === 'Holt-Winters' && !row.redundant)
  const selected = rows.find((row) => row.selected && !row.redundant)
  const lowest = rows
    .filter((row) => !row.redundant && row.metrics.RMSE !== null)
    .reduce<(typeof rows)[number] | undefined>((best, row) => (!best || (row.metrics.RMSE ?? Infinity) < (best.metrics.RMSE ?? Infinity) ? row : best), undefined)

  return (
    <Sections>
      <Section
        title="What happens when one forecast has to cover the whole test day?"
        finding={
          reference ? (
            <>
              It degrades sharply. From a single origin at {formatUtc(data.origin, true)}, the selected SARIMA's {formatCount(data.steps)}-step path had RMSE {fmt(reference.selected_rmse)}, {relative(reference.improvement_percent)} {reference.baseline} ({fmt(reference.baseline_rmse)}), the reference chosen on validation.
              {holtWinters && holtWinters === lowest ? ` Holt–Winters, a comparator outside the selection pool, had the lowest RMSE on this path (${fmt(holtWinters.metrics.RMSE)}).` : ''}
              {selected?.metrics.Bias ? ` The SARIMA path under-predicted on average (bias ${fmt(selected.metrics.Bias)} tokens per minute, actual minus prediction).` : ''}
            </>
          ) : (
            `One origin at ${formatUtc(data.origin, true)} and a ${formatCount(data.steps)}-step path over Day 5.`
          )
        }
      >
        <TrajectoryChart data={data} />
        <p className={styles.note}>
          This design is separate from the rolling-origin test. Rolling origins re-forecast every minute with the latest observations; here nothing after the origin is used, so errors compound across the day. The two sets of numbers cannot be pooled or ranked together.
        </p>
      </Section>

      <Section
        title="How does the error change with lead time?"
        finding={`RMSE by block of lead time: ${data.lead_blocks
          .map((row) => `${fmt(row.RMSE, 0)} for minutes ${formatCount(row.first_lead)}–${formatCount(row.last_lead)}`)
          .join(', ')}. ${data.lead_block_note}`}
      >
        <DataTable
          label="Fixed-origin errors by lead block"
          caption="Selected SARIMA, Day 5. Each row summarizes the realized errors over a range of steps after the origin."
          rows={data.lead_blocks}
          columns={[
            { key: 'leads', label: 'Leads (minutes)', value: (row) => row.first_lead, rowHeader: true, render: (row) => `${formatCount(row.first_lead)}–${formatCount(row.last_lead)}` },
            { key: 'n', label: 'n', value: (row) => row.n, numeric: true, render: (row) => formatCount(row.n) },
            { key: 'rmse', label: 'RMSE', value: (row) => row.RMSE, numeric: true },
            { key: 'mae', label: 'MAE', value: (row) => row.MAE, numeric: true },
            { key: 'smape', label: 'sMAPE (%)', value: (row) => row.sMAPE, numeric: true, digits: 3 },
            { key: 'bias', label: 'Bias', value: (row) => row.Bias, numeric: true },
          ]}
          rowKey={(row) => String(row.first_lead)}
          exportName="cloudcast-fixed-origin-lead-blocks.csv"
        />
      </Section>

      <Section title="How did every model do on the fixed-origin path?" finding="All saved results for this design. Every row is one 1,440-step path from the same origin, scored on the raw token scale.">
        {comparison.isError ? <SeriesError onRetry={() => void comparison.refetch()} /> : null}
        {comparison.data ? (
          <ComparisonTable
            rows={comparison.data.rows}
            label="Fixed-origin test results"
            caption={`Fixed-origin test: one origin at ${formatUtc(data.origin, true)}, ${formatCount(data.steps)} steps. Holt–Winters did not save a bias, so that cell is empty.`}
            exportName="cloudcast-fixed-origin-test.csv"
          />
        ) : null}
      </Section>
    </Sections>
  )
}

function TrajectoryChart({ data }: { data: FixedOriginResponse }) {
  const palette = useChartTheme()
  const axis = useMemo(() => minuteAxis(data.start, data.actual.length, data.step_seconds), [data])

  const traces = useMemo(() => {
    const colors: Record<string, string> = {
      'Selected SARIMA': palette.series[0],
      'Seasonal naive': palette.series[1],
      'Holt-Winters': palette.series[2],
    }
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Observed',
        x: axis.times,
        y: data.actual,
        customdata: axis.labels,
        line: { color: palette.observed, width: 1 },
        hovertemplate: '%{customdata}<br>Observed %{y:,.0f}<extra></extra>',
      },
      ...data.trajectories.map((trajectory, index) => ({
        type: 'scatter',
        mode: 'lines',
        name: trajectory.label,
        x: axis.times,
        y: trajectory.values,
        customdata: axis.labels,
        line: { color: colors[trajectory.label] ?? palette.series[index % palette.series.length], width: 1.6 },
        hovertemplate: `%{customdata}<br>${trajectory.label} %{y:,.0f}<extra></extra>`,
      })),
    ]
  }, [axis, data, palette])

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      showlegend: true,
      legend: { orientation: 'h', x: 0, y: 1.1, font: base.font },
      margin: { l: 76, r: 12, t: 36, b: 48 },
      xaxis: { ...base.xaxis, tickformat: '%d %b\n%H:%M', title: { ...base.xaxis.title, text: 'Time (UTC)' } },
      yaxis: { ...base.yaxis, title: { ...base.yaxis.title, text: 'Generated tokens per minute' } },
    }
  }, [palette])

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Day 5 forecast paths from one origin</h3>
      <InteractiveChart
        data={traces}
        layout={layout}
        viewKey={`fixed-origin|${palette.canvas}`}
        height={420}
        emptyLabel="No forecast paths were saved."
        exportCsv={{
          fileName: 'cloudcast-fixed-origin-paths.csv',
          headers: ['minute_utc', 'observed', ...data.trajectories.map((trajectory) => trajectory.label)],
          rows: () => data.actual.map((value, index) => [minuteIso(data.start, index, data.step_seconds), value, ...data.trajectories.map((trajectory) => trajectory.values[index])]),
          available: true,
        }}
      />
      <p className={styles.caption}>
        Saved point forecasts only; no prediction intervals were produced for this design. Click a legend entry to hide or show a path.
      </p>
    </div>
  )
}
