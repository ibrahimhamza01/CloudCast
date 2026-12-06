import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

import { ResearchReportLink } from '../../components/research/ResearchReport.tsx'
import { ButtonLink, TextLink } from '../../components/ui/Button.tsx'
import buttons from '../../components/ui/Button.module.css'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { ApiError } from '../../services/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { useDataset, useOverview } from '../../services/queries.ts'
import type { DatasetResponse, OverviewResponse, ReferenceComparison } from '../../types/api.ts'
import { formatCount, formatShare, formatUnsignedPercent } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { ForecastPreview } from './ForecastPreview.tsx'
import styles from './Home.module.css'

const STEPS = [
  {
    index: '01',
    title: 'Requests arrive unevenly',
    body: 'Language-model services do not receive a steady stream of work. The number of inference requests rises and falls through the day.',
  },
  {
    index: '02',
    title: 'Tokens record the work',
    body: 'Generated tokens are the units of text a model produces. CloudCast groups these counts by request arrival minute to estimate inference demand.',
  },
  {
    index: '03',
    title: 'A forecast looks ahead',
    body: 'From the demand recorded up to one minute, a statistical model estimates the minutes that follow. The aim is to see a possible workload before it arrives.',
  },
  {
    index: '04',
    title: 'Accuracy is tested',
    body: 'CloudCast asks how close those estimates get, at which horizons, and where they fail. A forecast is only as useful as the evaluation that supports it.',
  },
]

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

function formatPeriod(start: string, end: string): string {
  return `${formatUtc(start).replace(' UTC', '')} – ${formatUtc(end).replace(' UTC', '')}, UTC`
}

function referenceName(name: string): string {
  if (name.startsWith('SES')) return 'simple exponential smoothing'
  if (name === 'Seasonal naive') return 'a seasonal naive forecast'
  return name
}

function longerHorizonOutcome(primary: number, rows: ReferenceComparison[]): 'mixed' | 'worse' | 'better' | 'unknown' {
  const longer = rows.filter((row) => row.horizon > primary)
  const worse = longer.some((row) => row.improvement_percent < 0)
  const better = longer.some((row) => row.improvement_percent > 0)
  if (worse && better) return 'mixed'
  if (worse) return 'worse'
  if (better) return 'better'
  return 'unknown'
}

function longerHorizonSentence(primary: number, rows: ReferenceComparison[]): string {
  const outcome = longerHorizonOutcome(primary, rows)
  if (outcome === 'mixed') return ' At longer horizons, the model did not consistently beat its reference baselines.'
  if (outcome === 'worse') return ' At longer horizons, the model did not beat its reference baselines.'
  return ''
}

function longerHorizonLabel(primary: number, rows: ReferenceComparison[]): string {
  const outcome = longerHorizonOutcome(primary, rows)
  if (outcome === 'mixed') return 'Not consistent'
  if (outcome === 'worse') return 'No improvement'
  if (outcome === 'better') return 'Improved'
  return 'Not reported'
}

export default function HomePage() {
  const { hash } = useLocation()

  useEffect(() => {
    if (!hash) return
    const node = document.getElementById(decodeURIComponent(hash.slice(1)))
    node?.scrollIntoView({ block: 'start' })
  }, [hash])

  return (
    <div className={styles.page}>
      <section className={styles.opening} id="forecast">
        <div className={styles.intro}>
          <p className={styles.kicker}>LLM inference workload forecasting</p>
          <h1>Anticipate inference demand before it arrives.</h1>
          <p className={styles.lede}>
            AI inference workloads fluctuate throughout the day. CloudCast uses historical Azure workload data and
            statistical forecasting models to investigate future token demand and support better-informed infrastructure
            capacity planning.
          </p>
          <div className={styles.actions}>
            <ButtonLink to="/forecast">Explore forecasts</ButtonLink>
            <ButtonLink to="/data" variant="secondary">
              Explore the dataset
            </ButtonLink>
          </div>
        </div>
        <ForecastPreview />
      </section>

      <section className={styles.section} aria-labelledby="problem-title">
        <h2 id="problem-title">The planning problem</h2>
        <p className={styles.sectionLead}>
          Capacity has to be available when inference work shows up. Forecasting is a way to estimate that work from
          history, and then to test whether the estimate holds.
        </p>
        <ol className={styles.steps}>
          {STEPS.map((step) => (
            <li key={step.index}>
              <span className={styles.index}>{step.index}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <DatasetSection />
      <FindingsSection />
    </div>
  )
}

function DatasetSection() {
  const dataset = useDataset()

  return (
    <section className={styles.section} id="dataset" aria-labelledby="dataset-title">
      <div className={styles.dataset}>
        <div>
          <h2 id="dataset-title">The record behind the forecast</h2>
          <p className={styles.sectionLead}>
            Each request’s context and generated tokens are counted in its UTC arrival minute. Generated-token demand is a workload proxy. GPU utilization, infrastructure capacity, and hardware requirements need separate measurements.
          </p>
          <p className={styles.later}>
            <TextLink to="/data">Explore the recorded data</TextLink>
          </p>
        </div>
        <div>
          {dataset.isPending ? (
            <p className={styles.status} role="status">
              Loading the trace summary.
            </p>
          ) : null}
          {dataset.isError ? (
            <ErrorState
              title="The dataset summary is unavailable"
              message={messageOf(dataset.error, 'The dataset summary could not be loaded.')}
              onRetry={() => void queryClient.invalidateQueries({ queryKey: ['dataset'] })}
            />
          ) : null}
          {dataset.data ? <DatasetFacts dataset={dataset.data} /> : null}
        </div>
      </div>
    </section>
  )
}

function DatasetFacts({ dataset }: { dataset: DatasetResponse }) {
  const days = dataset.observation_count % 1440 === 0 ? dataset.observation_count / 1440 : null
  const dayLabel = days === 5 ? 'Five consecutive days' : days ? `${days} consecutive days` : null
  const source = dataset.source.includes('Azure LLM Inference Trace 2024')
    ? 'Microsoft Azure LLM Inference Trace 2024'
    : dataset.source

  return (
    <div>
      <dl className={styles.facts}>
        <div>
          <dt>Trace</dt>
          <dd>{source}</dd>
        </div>
        <div>
          <dt>Period</dt>
          <dd>{formatPeriod(dataset.range.start, dataset.range.end)}</dd>
        </div>
        <div>
          <dt>Record</dt>
          <dd>
            {formatCount(dataset.observation_count)} one-minute observations
            {dayLabel ? `, ${dayLabel.charAt(0).toLowerCase()}${dayLabel.slice(1)}` : ''}
          </dd>
        </div>
        <div>
          <dt>Services</dt>
          <dd>Code completion and conversational inference</dd>
        </div>
      </dl>
      <div className={styles.composition}>
        <div className={styles.split} aria-hidden="true">
          <span className={styles.conversation} style={{ width: `${dataset.composition.conversation_share * 100}%` }} />
          <span className={styles.code} style={{ width: `${dataset.composition.code_share * 100}%` }} />
        </div>
        <p>
          <span>Conversation {formatShare(dataset.composition.conversation_share)}</span>
          <span>Code completion {formatShare(dataset.composition.code_share)}</span>
        </p>
      </div>
    </div>
  )
}

function FindingsSection() {
  const overview = useOverview()

  return (
    <section className={styles.section} id="findings" aria-labelledby="findings-title">
      <h2 id="findings-title">What the study found</h2>
      {overview.isPending ? (
        <p className={styles.status} role="status">
          Loading the published test comparison.
        </p>
      ) : null}
      {overview.isError ? (
        <ErrorState
          title="The evaluation summary is unavailable"
          message={messageOf(overview.error, 'The evaluation summary could not be loaded.')}
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['overview'] })}
        />
      ) : null}
      {overview.data ? <FindingsBody overview={overview.data} /> : null}
      <p className={styles.note}>
        <ResearchReportLink className={buttons.textLink}>Read the full research report</ResearchReportLink>
      </p>
    </section>
  )
}

function FindingsBody({ overview }: { overview: OverviewResponse }) {
  const performance = overview.test_performance
  const improvement = performance?.improvement_percent
  const baseline = performance?.reference_baseline
  const comparable = improvement != null && baseline && performance
  const modest = comparable && improvement > 0 && Math.abs(improvement) < 5

  return (
    <>
      <p className={styles.sectionLead}>
        {comparable ? (
          <>
            At the primary horizon of {performance.primary_horizon} minutes, the selected model’s test RMSE was{' '}
            {formatUnsignedPercent(improvement)} {improvement >= 0 ? 'lower' : 'higher'} than {referenceName(baseline)}.
            RMSE summarizes how far forecasts sit from recorded demand; lower is closer.
            {modest ? ' The difference is modest.' : ''}
            {longerHorizonSentence(performance.primary_horizon, performance.reference_comparisons)}
          </>
        ) : (
          <>The published test comparison is not available from the service.</>
        )}
      </p>
      {comparable ? (
        <dl className={styles.results}>
          <div>
            <dt>Primary horizon</dt>
            <dd>{performance.primary_horizon} min</dd>
          </div>
          <div>
            <dt>Test comparison</dt>
            <dd>
              {formatUnsignedPercent(improvement)} {improvement >= 0 ? 'lower' : 'higher'} RMSE
            </dd>
          </div>
          <div>
            <dt>Longer horizons</dt>
            <dd>{longerHorizonLabel(performance.primary_horizon, performance.reference_comparisons)}</dd>
          </div>
        </dl>
      ) : null}
      <p className={styles.note}>{limitationText(overview)}</p>
      <div className={styles.researchLinks}>
        <TextLink to="/analysis">Statistical Analysis</TextLink>
        <TextLink to="/models">Model Performance</TextLink>
        <TextLink to="/diagnostics">Model Diagnostics</TextLink>
        <TextLink to="/methodology">About the Research</TextLink>
      </div>
    </>
  )
}

function limitationText(overview: OverviewResponse): string {
  const parts = [
    'The comparison is the published test evaluation, not the single forecast drawn above.',
  ]
  if (overview.whiteness?.whiteness_rejected) {
    parts.push('Residual checks reject whiteness, so the model leaves structure in the series unexplained.')
  }
  if (!overview.live_telemetry) {
    parts.push('The series is a historical trace, not live infrastructure telemetry.')
  }
  parts.push('Generated-token demand is not a measurement of GPU use or capacity.')
  return parts.join(' ')
}
