import { ChartErrorBoundary } from '../../components/charts/ChartFrame.tsx'
import { CloudChart } from '../../components/charts/CloudChart.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { ReplayResponse } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { errorConventionLabel, formatUtc, toPlotDate } from '../../utils/time.ts'
import styles from './Overview.module.css'

function safeSource(source: string): string | null {
  if (source.includes(':\\') || source.includes(':/') || source.startsWith('/')) return null
  return source
}

export function TestReplayChart({ replay }: { replay: ReplayResponse }) {
  const palette = useChartTheme()
  if (replay.single_origin_path || replay.design !== 'rolling_origin_endpoint') {
    return (
      <EmptyState
        title="Rolling evaluation unavailable"
        message="The response is not a rolling-origin endpoint table, so it is not plotted as the Day 5 test."
      />
    )
  }

  const base = baseLayout(palette)
  const layout = {
    ...base,
    hovermode: 'x unified',
    xaxis: {
      ...base.xaxis,
      title: { text: 'Target time (UTC)', font: base.font },
      tickformat: '%b %d\n%H:%M',
    },
    yaxis: {
      ...base.yaxis,
      title: { text: 'Generated tokens/minute', font: base.font },
    },
  }
  const stamps = replay.points.map((point) => formatUtc(point.target, true))
  const data = [
    {
      type: 'scatter',
      mode: 'lines',
      name: 'Actual',
      x: replay.points.map((point) => toPlotDate(point.target)),
      y: replay.points.map((point) => point.actual),
      customdata: stamps,
      line: { color: palette.series[1], width: 1.4 },
      hovertemplate: 'Actual %{y:,.0f}<extra></extra>',
    },
    {
      type: 'scatter',
      mode: 'lines',
      name: 'SARIMA prediction',
      x: replay.points.map((point) => toPlotDate(point.target)),
      y: replay.points.map((point) => point.prediction),
      line: { color: palette.series[0], width: 1.4 },
      hovertemplate: 'Prediction %{y:,.0f}<extra></extra>',
    },
  ]
  const source = safeSource(replay.source)

  return (
    <div>
      <ChartErrorBoundary>
        <div className={styles.compactChart}>
          <CloudChart data={data} layout={layout} />
        </div>
      </ChartErrorBoundary>
      <p className={styles.note}>
        {formatCount(replay.n)} endpoints · lead {replay.horizon} · {replay.protocol}.{' '}
        {errorConventionLabel(replay.error_convention)}
        {replay.live_telemetry ? '' : ' Historical test record.'}
        {source ? ` Source ${source}.` : ''}
      </p>
    </div>
  )
}
