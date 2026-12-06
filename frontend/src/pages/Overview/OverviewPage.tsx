import { Link } from 'react-router-dom'

import { ButtonLink } from '../../components/ui/Button.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { LoadingState } from '../../components/ui/LoadingState.tsx'
import { Metric } from '../../components/ui/Metric.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { Panel } from '../../components/ui/Panel.tsx'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { useDataset, useOverview, useReadiness, useSeries } from '../../services/queries.ts'
import type { ReferenceComparison } from '../../types/api.ts'
import {
  formatCompact,
  formatPercent,
  formatRmse,
  formatTokens,
  formatUnsignedPercent,
  improvementPhrase,
  improvementTone,
} from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { CompositionBar } from './CompositionBar.tsx'
import { WorkloadChart } from './WorkloadChart.tsx'
import styles from './Overview.module.css'

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'The overview could not be loaded.'
}

function horizonCaveat(rows: ReferenceComparison[]): string | null {
  const worse = rows.filter((row) => row.improvement_percent < 0).sort((a, b) => a.horizon - b.horizon)
  if (worse.length === 0) return null
  const parts = worse.map((row) => {
    const label = row.mode === 'fixed' ? `the ${row.horizon.toLocaleString('en-US')}-step fixed origin` : `the ${row.horizon}-minute horizon`
    return `${label} is ${formatUnsignedPercent(row.improvement_percent)} higher RMSE than ${row.baseline}`
  })
  return `Longer horizons do not all improve on the reference: ${parts.join('; ')}.`
}

export default function OverviewPage() {
  const readiness = useReadiness()
  const overview = useOverview()
  const dataset = useDataset()
  const series = useSeries()

  function retry() {
    void queryClient.invalidateQueries()
  }

  if (readiness.isPending || overview.isPending || dataset.isPending) {
    return (
      <div className={styles.page} role="status" aria-label="Loading overview">
        <div className={styles.skeletonTitle} />
        <div className={styles.skeletonKpis} />
        <div className={styles.skeletonChart} />
      </div>
    )
  }

  if (readiness.isError || overview.isError || dataset.isError || readiness.data?.ready === false) {
    const problems = readiness.data?.problems.filter(Boolean) ?? []
    return (
      <ErrorState
        title="Overview data is unavailable"
        message={problems.length > 0 ? problems.join(' ') : messageOf(readiness.error ?? overview.error ?? dataset.error)}
        onRetry={retry}
      />
    )
  }

  const summary = overview.data
  const performance = summary.test_performance
  const improvement = performance?.improvement_percent
  const baseline = performance?.reference_baseline
  const rmse = performance?.primary_test_rmse
  const caveat = performance ? horizonCaveat(performance.reference_comparisons) : null
  const selection = summary.selection

  return (
    <div className={styles.page}>
      <PageHeader
        title="Workload overview"
        subtitle="CloudCast forecasts generated-token demand for LLM inference. The series on this page is the historical Azure trace, recorded in UTC."
        meta={`${formatUtc(summary.period.start, true)} – ${formatUtc(summary.period.end, true)} · ${summary.observation_count.toLocaleString('en-US')} minutes`}
        actions={<ButtonLink to="/forecast">Generate a forecast</ButtonLink>}
      />

      <section className={styles.kpis} aria-label="Primary metrics">
        <Metric
          label="Mean demand"
          value={formatCompact(summary.mean_generated_tokens)}
          exact={`${formatTokens(summary.mean_generated_tokens)} ${summary.unit}`}
          unit={summary.unit}
        />
        <Metric
          label="Peak demand"
          value={formatCompact(summary.peak_generated_tokens)}
          exact={`${formatTokens(summary.peak_generated_tokens)} ${summary.unit} at ${formatUtc(summary.peak_at, true)}`}
          unit={summary.unit}
          detail={formatUtc(summary.peak_at, true)}
        />
        <Metric
          label="15-minute test error"
          value={rmse == null ? 'Unavailable' : formatCompact(rmse)}
          exact={rmse == null ? undefined : `${formatRmse(rmse)} RMSE at ${performance?.primary_horizon} minutes`}
          unit={rmse == null ? undefined : 'RMSE'}
        />
        <Metric
          label={baseline ? `Versus ${baseline}` : '15-minute comparison'}
          value={improvement == null ? 'Unavailable' : formatPercent(improvement)}
          exact={
            improvement == null || baseline == null
              ? undefined
              : `${formatPercent(improvement)} ${improvementPhrase(improvement)} than ${baseline} at 15 minutes`
          }
          unit={improvement == null ? undefined : improvementPhrase(improvement)}
          tone={improvement == null ? 'neutral' : improvementTone(improvement)}
        />
      </section>

      <Panel
        title="Generated-token demand"
        description="One-minute demand across the recorded period."
        actions={<Link to="/data">Data Explorer</Link>}
      >
        <div className={styles.chartSlot}>
          {series.isPending ? <LoadingState label="Loading workload series" /> : null}
          {series.isError ? (
            <ErrorState title="The workload series is unavailable" message={messageOf(series.error)} onRetry={() => void series.refetch()} />
          ) : null}
          {series.data ? (
            <WorkloadChart
              series={series.data}
              partitions={dataset.data.partitions}
              rangeStart={dataset.data.range.start}
              rangeEnd={dataset.data.range.end}
              quietBands
            />
          ) : null}
        </div>
      </Panel>

      <div className={styles.columns}>
        <Panel title="Workload composition" description="Conversation and code-completion demand across the full trace.">
          <CompositionBar composition={dataset.data.composition} />
        </Panel>
        <Panel title="Forecast performance" description="The published 15-minute test result for the selected model.">
          {performance && rmse != null && improvement != null && baseline ? (
            <div className={styles.performance}>
              <p>
                Test RMSE is {formatRmse(rmse)}, {formatPercent(improvement)} {improvementPhrase(improvement)} than {baseline}.
              </p>
              {selection ? (
                <p>
                  {selection.model} on the {selection.scale} scale, chosen by {selection.selection_horizon}-minute validation performance.
                  The test period was not used to select it.
                </p>
              ) : null}
              {caveat ? <p>{caveat}</p> : null}
              {summary.whiteness?.whiteness_rejected ? (
                <p>Residual whiteness is rejected, so the model does not account for every pattern in the series.</p>
              ) : null}
              <nav className={styles.links} aria-label="Related research">
                <Link to="/forecast">Forecast Lab</Link>
                <Link to="/models">Model comparison</Link>
                <Link to="/diagnostics">Diagnostics</Link>
                <Link to="/methodology">Methodology</Link>
              </nav>
            </div>
          ) : (
            <EmptyState title="Forecast performance unavailable" message="The published 15-minute test result was not returned." />
          )}
        </Panel>
      </div>
    </div>
  )
}
