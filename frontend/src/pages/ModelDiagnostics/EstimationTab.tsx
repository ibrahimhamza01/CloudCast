import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { stackedLayout } from '../../components/research/charts.ts'
import { DataTable } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtSig, scaleLabel } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useEstimation } from '../../services/queries.ts'
import type { EstimationResponse } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { flag, modelKey, num, parameterLabel, sentenceCase, text } from './diagnostics.ts'

const LM_STEP = String.raw`\left(J^{\top}J+\mu\,\operatorname{diag}\!\left(J^{\top}J\right)\right)\delta=-J^{\top}e`
const LM_RULE = String.raw`\mu\leftarrow\begin{cases}\mu/3 & \text{if }\ \mathrm{SSE}(\beta+\delta)<\mathrm{SSE}(\beta)\ \text{(step accepted)}\\ 10\,\mu & \text{otherwise (step rejected)}\end{cases}`
const INTERVAL = String.raw`\hat{\beta}_i\pm t_{0.975,\,\nu}\sqrt{\left[\hat{\sigma}^{2}\left(J^{\top}J\right)^{-1}\right]_{ii}}`

type Multistart = EstimationResponse['multistart'][number]

function spread(rows: Multistart[]): number | null {
  const estimates = rows.map((row) => row.estimate).filter((value): value is number[] => Array.isArray(value) && value.length > 0)
  if (estimates.length < 2) return null
  let largest = 0
  for (let index = 0; index < estimates[0].length; index += 1) {
    const values = estimates.map((estimate) => estimate[index])
    largest = Math.max(largest, Math.max(...values) - Math.min(...values))
  }
  return largest
}

export function EstimationTab() {
  const query = useEstimation()
  return (
    <QueryView query={query} label="Loading estimation results" title="Estimation results are unavailable">
      {(data) => <Estimation data={data} />}
    </QueryView>
  )
}

function Estimation({ data }: { data: EstimationResponse }) {
  const options = data.traces.map((trace) => ({ value: modelKey(trace.scale, trace.model), label: `${trace.model} · ${scaleLabel(trace.scale)}` }))
  const initial = options.find((option) => option.value === 'raw|SARIMA(0,1,1)(1,0,0)[1440]')?.value ?? options[0]?.value ?? ''
  const [choice, setChoice] = useState(initial)
  const scales = [...new Set(data.fits.map((row) => text(row, 'scale')))]
  const [scale, setScale] = useState(scales[0] ?? 'raw')

  const trace = data.traces.find((item) => modelKey(item.scale, item.model) === choice)
  const starts = data.multistart.filter((row) => modelKey(row.scale, row.model) === choice)
  const converged = starts.filter((row) => row.status.includes('converged'))
  const difference = spread(converged)
  const statuses = [...new Set(data.fits.map((row) => text(row, 'status')))]
  const parameterNames = (row: Multistart) => {
    const names = data.estimates.filter((item) => text(item, 'model') === row.model && text(item, 'scale') === row.scale).map((item) => parameterLabel(text(item, 'parameter')))
    return names
  }

  return (
    <Sections>
      <Section
        title="How were the coefficients estimated?"
        finding={`With a hand-written Levenberg–Marquardt routine minimizing the conditional sum of squared one-step errors on the first ${formatCount(data.fit_rows)} minutes (Days 1–3). Each of the ${data.fits.length} model fits started from four different points and kept the start with the lowest error. Final status: ${statuses.map(sentenceCase).join(', ')}. These results are read from saved outputs; nothing is re-estimated in the app.`}
      >
        <div className={styles.controls}>
          <Select label="Model" id="estimation-model" value={choice} options={options} onChange={(event) => setChoice(event.target.value)} />
        </div>
        {trace ? <ConvergenceChart trace={trace} /> : null}
      </Section>

      <Section
        title="Did different starting points agree?"
        finding={
          converged.length
            ? `${converged.length} of ${starts.length} starts converged for this model${difference !== null ? `, and their estimates differ by at most ${fmtSig(difference, 3)}` : ''}. Agreement across starts suggests the optimizer found the same minimum rather than a local one.`
            : 'No start converged for this model.'
        }
      >
        <DataTable
          label="Multistart results"
          rows={starts}
          columns={[
            {
              key: 'start',
              label: 'Start',
              value: (row) => row.start,
              rowHeader: true,
              render: (row) => (
                <>
                  {row.start ?? '—'}
                  {row.selected ? <span className={`${styles.tag} ${styles.tagSelected}`}>Kept</span> : null}
                </>
              ),
            },
            { key: 'initial', label: 'Initial values', value: (row) => (row.initial ? row.initial.map((value) => fmt(value, 3)).join(', ') : null), sortable: false },
            {
              key: 'estimate',
              label: `Estimate (${starts[0] ? parameterNames(starts[0]).join(', ') : ''})`,
              value: (row) => (row.estimate ? row.estimate.map((value) => fmt(value, 4)).join(', ') : null),
              sortable: false,
            },
            { key: 'sse', label: 'SSE', value: (row) => row.SSE, numeric: true, render: (row) => fmtSig(row.SSE, 8) },
            { key: 'steps', label: 'Accepted steps', value: (row) => row.accepted_steps, numeric: true, digits: 0 },
            { key: 'gradient', label: 'Gradient norm', value: (row) => row.gradient, numeric: true, render: (row) => fmtSig(row.gradient, 3) },
            { key: 'status', label: 'Status', value: (row) => sentenceCase(row.status) },
          ]}
          rowKey={(row) => String(row.start)}
          highlight={(row) => row.selected}
        />
      </Section>

      <Section
        title="What did each fit produce?"
        finding="Fit summaries and estimates, one scale at a time: sums of squares on the raw and log scales measure different quantities and cannot be compared."
      >
        <div className={styles.controls}>
          <div className={styles.field}>
            <span>Scale</span>
            <SegmentedControl label="Estimation scale" value={scale} options={scales.map((value) => ({ value, label: scaleLabel(value) }))} onChange={setScale} />
          </div>
        </div>
        <DataTable
          label={`Fit diagnostics, ${scaleLabel(scale)} scale`}
          rows={data.fits.filter((row) => text(row, 'scale') === scale)}
          columns={[
            { key: 'model', label: 'Model', value: (row) => text(row, 'model'), rowHeader: true },
            { key: 'status', label: 'Status', value: (row) => sentenceCase(text(row, 'status')) },
            { key: 'n_eff', label: 'Effective n', value: (row) => num(row, 'n_effective'), numeric: true, render: (row) => formatCount(num(row, 'n_effective') ?? 0) },
            { key: 'burn', label: 'Burn-in', value: (row) => num(row, 'burn_in'), numeric: true, digits: 0 },
            { key: 'sse', label: 'SSE', value: (row) => num(row, 'SSE'), numeric: true, render: (row) => fmtSig(num(row, 'SSE'), 6) },
            { key: 'var', label: 'Innovation variance', value: (row) => num(row, 'error_variance'), numeric: true, render: (row) => fmtSig(num(row, 'error_variance'), 5) },
            { key: 'steps', label: 'Accepted steps', value: (row) => num(row, 'accepted_steps'), numeric: true, digits: 0 },
            { key: 'gradient', label: 'Gradient norm', value: (row) => num(row, 'gradient'), numeric: true, render: (row) => fmtSig(num(row, 'gradient'), 3) },
            { key: 'cond', label: 'Jacobian condition', value: (row) => num(row, 'jacobian_condition'), numeric: true, render: (row) => fmtSig(num(row, 'jacobian_condition'), 4) },
            { key: 'boundary', label: 'Near bound', value: (row) => flag(row, 'near_boundary') },
          ]}
          rowKey={(row) => text(row, 'model')}
        />
        <DataTable
          label={`Coefficient estimates, ${scaleLabel(scale)} scale`}
          rows={data.estimates.filter((row) => text(row, 'scale') === scale)}
          columns={[
            { key: 'model', label: 'Model', value: (row) => text(row, 'model'), rowHeader: true },
            { key: 'parameter', label: 'Parameter', value: (row) => parameterLabel(text(row, 'parameter')) },
            { key: 'estimate', label: 'Estimate', value: (row) => num(row, 'estimate'), numeric: true, digits: 4 },
            { key: 'se', label: 'Std. error', value: (row) => num(row, 'std_error'), numeric: true, digits: 4 },
            { key: 'low', label: '95% CI low', value: (row) => num(row, 'CI_low'), numeric: true, digits: 4 },
            { key: 'high', label: '95% CI high', value: (row) => num(row, 'CI_high'), numeric: true, digits: 4 },
            { key: 'zero', label: 'Zero in CI', value: (row) => flag(row, 'zero_in_CI') },
          ]}
          rowKey={(row) => `${text(row, 'model')}|${text(row, 'parameter')}`}
          exportName={`cloudcast-lm-estimates-${scale}.csv`}
        />
      </Section>

      <DisclosureGroup>
        <Disclosure title="The Levenberg–Marquardt update">
          <div className={styles.equations}>
            <p>At each iteration the step <InlineMath tex={String.raw`\delta`} /> is computed from the residual vector <InlineMath tex="e" /> and its Jacobian <InlineMath tex="J" /> with respect to the coefficients <InlineMath tex={String.raw`\beta`} />.</p>
            <BlockMath tex={LM_STEP} />
            <p>and the damping μ, starting at 0.001, adapts after each trial step:</p>
            <BlockMath tex={LM_RULE} />
            <p>
              Rejecting steps that move a coefficient beyond <InlineMath tex={String.raw`\pm ${data.coefficient_bound}`} /> keeps the moving-average and autoregressive factors invertible and stationary. The confidence intervals use local covariance at the optimum and <InlineMath tex={String.raw`\nu`} /> residual degrees of freedom.
            </p>
            <BlockMath tex={INTERVAL} />
          </div>
        </Disclosure>
        <Disclosure title="Notes recorded with the estimation run">
          <div className={styles.prose}>
            <ul>
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </Disclosure>
      </DisclosureGroup>
    </Sections>
  )
}

function ConvergenceChart({ trace }: { trace: EstimationResponse['traces'][number] }) {
  const palette = useChartTheme()

  const data = useMemo(() => {
    const colors = trace.accepted.map((accepted) => (accepted ? palette.series[0] : palette.series[3]))
    return [
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Relative SSE',
        x: trace.iteration,
        y: trace.relative_sse,
        customdata: trace.accepted.map((accepted) => (accepted ? 'accepted' : 'rejected')),
        marker: { size: 6, color: colors },
        line: { color: palette.series[0], width: 1.4 },
        hovertemplate: 'Iteration %{x}<br>SSE / initial SSE %{y:.6f}<br>Step %{customdata}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Damping μ',
        x: trace.iteration,
        y: trace.mu,
        yaxis: 'y2',
        marker: { size: 5, color: colors },
        line: { color: palette.muted, width: 1.2 },
        hovertemplate: 'Iteration %{x}<br>μ %{y:.3e}<extra></extra>',
      },
    ]
  }, [palette, trace])

  const layout = useMemo(() => {
    const base = stackedLayout(palette, ['SSE / initial SSE', 'Damping μ'], { gap: 0.12, xTitle: 'Iteration' })
    return {
      ...base,
      xaxis: { ...(base.xaxis as Record<string, unknown>), tickformat: 'd', type: 'linear' },
      yaxis2: { ...(base.yaxis2 as Record<string, unknown>), type: 'log', tickformat: '.0e' },
    }
  }, [palette])

  const rejected = trace.accepted.filter((accepted) => !accepted).length
  const last = trace.relative_sse[trace.relative_sse.length - 1]

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Convergence of the kept start</h3>
      <InteractiveChart
        data={data}
        layout={layout}
        viewKey={`${trace.scale}|${trace.model}|${palette.canvas}`}
        height={420}
        emptyLabel="No iterations were saved."
        exportCsv={{
          fileName: `cloudcast-lm-trace-${trace.scale}.csv`,
          headers: ['iteration', 'relative_sse', 'mu', 'accepted'],
          rows: () => trace.iteration.map((iteration, index) => [iteration, trace.relative_sse[index], trace.mu[index], trace.accepted[index] ? 'true' : 'false']),
          available: true,
        }}
      />
      <p className={styles.caption}>
        {Math.max(0, trace.iteration.length - 1)} trial steps after the start, {rejected} rejected (marked in a second color). The error falls to {fmt(last, 4)} of its starting value. The sum of squares is divided by its value at the kept start, so traces show the path, not the absolute fit.
      </p>
    </div>
  )
}
