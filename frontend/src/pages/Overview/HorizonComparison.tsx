import { ChartErrorBoundary } from '../../components/charts/ChartFrame.tsx'
import { CloudChart } from '../../components/charts/CloudChart.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { ReferenceComparison } from '../../types/api.ts'
import { formatPercent, formatRmse, improvementPhrase } from '../../utils/format.ts'
import styles from './Overview.module.css'

export function HorizonComparison({ rows }: { rows: ReferenceComparison[] }) {
  const palette = useChartTheme()
  const rolling = rows
    .filter((row) => row.mode === 'rolling' && [1, 15, 30, 60].includes(row.horizon))
    .sort((a, b) => a.horizon - b.horizon)
  const fixed = rows.filter((row) => row.mode === 'fixed')

  if (rolling.length === 0 && fixed.length === 0) {
    return <EmptyState title="Horizon results unavailable" message="The published rolling and fixed-origin comparisons were not returned." />
  }

  const layout = {
    ...baseLayout(palette),
    barmode: 'group',
    margin: { ...baseLayout(palette).margin, b: 72 },
    xaxis: {
      ...baseLayout(palette).xaxis,
      title: { text: 'Rolling horizon (minutes)', font: baseLayout(palette).font },
      type: 'category',
    },
    yaxis: {
      ...baseLayout(palette).yaxis,
      title: { text: 'RMSE', font: baseLayout(palette).font },
    },
  }

  const data = [
    {
      type: 'bar',
      name: 'SARIMA',
      x: rolling.map((row) => String(row.horizon)),
      y: rolling.map((row) => row.sarima_rmse),
      marker: { color: palette.series[0] },
      hovertemplate: 'SARIMA<br>%{x} min<br>RMSE %{y:,.2f}<extra></extra>',
    },
    {
      type: 'bar',
      name: 'Reference baseline',
      x: rolling.map((row) => String(row.horizon)),
      y: rolling.map((row) => row.baseline_rmse),
      customdata: rolling.map((row) => `${row.baseline} · ${formatPercent(row.improvement_percent)} · ${improvementPhrase(row.improvement_percent)}`),
      marker: { color: palette.series[2] },
      hovertemplate: '%{customdata}<br>%{x} min<br>RMSE %{y:,.2f}<extra></extra>',
    },
  ]

  return (
    <div>
      {rolling.length > 0 ? (
        <ChartErrorBoundary>
          <div className={styles.compactChart}>
            <CloudChart data={data} layout={layout} />
          </div>
        </ChartErrorBoundary>
      ) : null}
      <ul className={styles.horizonList}>
        {rolling.map((row) => (
          <li key={`${row.mode}-${row.horizon}`}>
            <span>{row.horizon} min</span>
            <strong>
              {formatPercent(row.improvement_percent)} · {improvementPhrase(row.improvement_percent)}
            </strong>
            <em>vs {row.baseline}</em>
          </li>
        ))}
      </ul>
      {fixed.map((row) => (
        <p key={`${row.mode}-${row.horizon}`} className={styles.fixed}>
          Fixed origin, {row.horizon} steps: SARIMA RMSE {formatRmse(row.sarima_rmse)} versus {row.baseline}{' '}
          {formatRmse(row.baseline_rmse)} ({formatPercent(row.improvement_percent)}, {improvementPhrase(row.improvement_percent)}).
          This result is not on the rolling-origin chart. n={row.n ?? 'unavailable'}.
        </p>
      ))}
    </div>
  )
}
