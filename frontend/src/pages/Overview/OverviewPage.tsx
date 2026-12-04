import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import {
  useDataset,
  useForecastState,
  useOverview,
  useReadiness,
  useSeries,
  useTestReplay,
} from '../../services/queries.ts'
import { ButtonLink } from '../../components/ui/Button.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { LoadingState } from '../../components/ui/LoadingState.tsx'
import { Metric } from '../../components/ui/Metric.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { Panel } from '../../components/ui/Panel.tsx'
import {
  formatPercent,
  formatRmse,
  formatTokens,
  improvementPhrase,
  improvementTone,
} from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { CompositionBar } from './CompositionBar.tsx'
import { HorizonComparison } from './HorizonComparison.tsx'
import { ModelSummary } from './ModelSummary.tsx'
import { PartitionBar } from './PartitionBar.tsx'
import { TestReplayChart } from './TestReplayChart.tsx'
import { WorkloadChart } from './WorkloadChart.tsx'
import styles from './Overview.module.css'

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'The overview could not be loaded.'
}

export default function OverviewPage() {
  const readiness = useReadiness()
  const overview = useOverview()
  const dataset = useDataset()
  const series = useSeries()
  const state = useForecastState()
  const replay = useTestReplay(state.data?.model)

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
  const primaryComparison = performance?.reference_comparisons.find(
    (row) => row.mode === 'rolling' && row.horizon === performance.primary_horizon,
  )
  const partitions = dataset.data.partitions
  const composition = dataset.data.composition

  return (
    <div className={styles.page}>
      <PageHeader
        title="Workload overview"
        subtitle="Historical Azure LLM inference demand and forecast performance."
        meta={`${summary.observation_count.toLocaleString('en-US')} minutes · ${formatUtc(summary.period.start, true)} – ${formatUtc(summary.period.end, true)}`}
        actions={<ButtonLink to="/forecast">Open Forecast Lab</ButtonLink>}
      />

      <section className={styles.kpis} aria-label="Primary metrics">
        <Metric
          label="Mean demand"
          value={formatTokens(summary.mean_generated_tokens)}
          unit={summary.unit}
        />
        <Metric
          label="Peak demand"
          value={formatTokens(summary.peak_generated_tokens)}
          unit={summary.unit}
          detail={formatUtc(summary.peak_at, true)}
        />
        <Metric
          label="15-minute test RMSE"
          value={performance?.primary_test_rmse == null ? 'Unavailable' : formatRmse(performance.primary_test_rmse)}
          unit={performance?.primary_test_rmse == null ? undefined : 'rolling origin'}
          detail={
            primaryComparison?.n
              ? `n=${primaryComparison.n.toLocaleString('en-US')} · horizon ${performance?.primary_horizon}`
              : undefined
          }
        />
        <Metric
          label={performance?.reference_baseline ? `Improvement vs ${performance.reference_baseline}` : 'Test improvement'}
          value={improvement == null ? 'Unavailable' : formatPercent(improvement)}
          unit={improvement == null ? undefined : improvementPhrase(improvement)}
          detail={performance?.primary_horizon ? `${performance.primary_horizon}-minute test RMSE` : undefined}
          tone={improvement == null ? 'neutral' : improvementTone(improvement)}
        />
      </section>

      <Panel title="Generated-token demand" description={dataset.data.source}>
        <div className={styles.chartSlot}>
          {series.isPending ? <LoadingState label="Loading workload series" /> : null}
          {series.isError ? (
            <ErrorState title="The workload series is unavailable" message={messageOf(series.error)} onRetry={() => void series.refetch()} />
          ) : null}
          {series.data ? (
            <WorkloadChart
              series={series.data}
              partitions={partitions}
              rangeStart={dataset.data.range.start}
              rangeEnd={dataset.data.range.end}
            />
          ) : null}
        </div>
      </Panel>

      <div className={styles.columns}>
        <Panel title="Sample partition" description="Chronological estimation, validation, and test blocks.">
          <PartitionBar partitions={partitions} total={dataset.data.observation_count} />
        </Panel>
        <Panel title="Service composition" description="Generated-token totals across the full trace.">
          <CompositionBar composition={composition} />
        </Panel>
      </div>

      <div className={styles.columns}>
        <Panel title="Selected model" description="Chosen by strict 15-minute validation RMSE, then refit for the test day.">
          {state.isPending ? <LoadingState label="Loading forecast state" /> : null}
          {state.isError ? (
            <ErrorState title="Forecast state is unavailable" message={messageOf(state.error)} onRetry={() => void state.refetch()} />
          ) : null}
          {state.isSuccess ? <ModelSummary overview={summary} state={state.data} /> : null}
        </Panel>
        <Panel title="Rolling test horizons" description="SARIMA against the validation-selected reference at each rolling horizon.">
          {performance ? (
            <HorizonComparison rows={performance.reference_comparisons} />
          ) : (
            <EmptyState title="Test comparison unavailable" message="The published test metrics were not returned." />
          )}
        </Panel>
      </div>

      <Panel
        title="Day 5 rolling forecasts"
        description="Historical 15-minute rolling-origin test performance. Each point is a separate origin, not one multi-step path."
      >
        {state.isSuccess && replay.isPending ? <LoadingState label="Loading rolling test forecasts" /> : null}
        {replay.isError ? (
          <ErrorState title="Rolling test forecasts are unavailable" message={messageOf(replay.error)} onRetry={() => void replay.refetch()} />
        ) : null}
        {replay.data ? <TestReplayChart replay={replay.data} /> : null}
        {!state.isPending && !state.isSuccess ? (
          <EmptyState
            title="Rolling forecast not requested"
            message="The selected model name did not load, so the official Day 5 replay was not requested."
          />
        ) : null}
      </Panel>
    </div>
  )
}
