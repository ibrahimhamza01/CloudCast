import { useMemo } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { DataTable } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtSig, scaleLabel } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useParameters } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { CoefficientSet, ParameterInterval, ParametersResponse } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { parameterLabel, sentenceCase } from './diagnostics.ts'

const MODEL_EQUATION = String.raw`\left(1-\Phi_1 B^{1440}\right)(1-B)\,y_t=\left(1+\theta_1 B\right)\varepsilon_t`
const THETA = String.raw`\theta_1`
const PHI = String.raw`\Phi_1`

function interval(row: ParameterInterval): string {
  return `${fmt(row.estimate, 4)} (95% CI ${fmt(row.ci_low, 4)} to ${fmt(row.ci_high, 4)})`
}

export function ParametersTab() {
  const query = useParameters()
  return (
    <QueryView query={query} label="Loading coefficients" title="Coefficient results are unavailable">
      {(data) => <Parameters data={data} />}
    </QueryView>
  )
}

function Parameters({ data }: { data: ParametersResponse }) {
  const operational = Object.fromEntries(data.operational.parameters.map((row) => [row.parameter, row]))
  const validation = Object.fromEntries(data.validation.parameters.map((row) => [row.parameter, row]))
  const allExcludeZero = [...data.operational.parameters, ...data.validation.parameters].every((row) => !row.zero_in_ci)

  const retained = data.retained.flatMap((model) =>
    model.parameters.map((row) => ({ ...row, model: model.model, scale: model.scale, selected: model.selected })),
  )

  return (
    <Sections>
      <Section
        title="What are the selected model's coefficients?"
        finding={
          operational.theta1 && operational.Phi1 ? (
            <>
              The operational set, refit on Days 1–4, has <InlineMath tex={`${THETA}=`} /> {interval(operational.theta1)} and <InlineMath tex={`${PHI}=`} /> {interval(operational.Phi1)}. The Days 1–3 validation estimates are <InlineMath tex={`${THETA}=`} /> {validation.theta1 ? interval(validation.theta1) : '—'} and <InlineMath tex={`${PHI}=`} /> {validation.Phi1 ? interval(validation.Phi1) : '—'}.
              {allExcludeZero ? ' Every interval excludes zero' : ' Not every interval excludes zero'}
              {allExcludeZero && validation.Phi1?.ci_low !== null && validation.Phi1?.ci_low !== undefined && Math.abs(validation.Phi1.ci_low) < 0.01
                ? <>, although the validation interval for <InlineMath tex={PHI} /> starts at only {fmt(validation.Phi1.ci_low, 4)}.</>
                : '.'}
            </>
          ) : (
            `${data.model} on the ${data.scale} scale.`
          )
        }
      >
        <div className={styles.equations}>
          <BlockMath tex={MODEL_EQUATION} />
          <p>
            Here <InlineMath tex="y_t" /> is generated-token demand, <InlineMath tex="B" /> shifts the series back one minute, <InlineMath tex={THETA} /> is the moving-average coefficient, and <InlineMath tex={PHI} /> is the daily seasonal autoregressive coefficient.
          </p>
        </div>
        <IntervalChart sets={[data.operational, data.validation]} />
        <p className={styles.note}>{data.interval_note}</p>
      </Section>

      <Section
        title="How do the two coefficient sets differ?"
        finding="They come from different estimation windows and serve different purposes, so they are reported side by side rather than averaged. The validation set is the one judged by strict validation; the operational set drives the published forecast and the Day 5 test."
      >
        <div className={styles.pair}>
          <CoefficientCard set={data.operational} />
          <CoefficientCard set={data.validation} />
        </div>
      </Section>

      <Section
        title="What did the other retained models estimate?"
        finding="Coefficients for all nine models in the selection pool, each estimated on Days 1–3. Log-scale coefficients describe the log series and are not directly comparable with raw-scale ones."
      >
        <DataTable
          label="Coefficients of the retained models"
          rows={retained}
          columns={[
            {
              key: 'model',
              label: 'Model',
              value: (row) => row.model,
              rowHeader: true,
              render: (row) => (
                <>
                  {row.model}
                  {row.selected ? <span className={`${styles.tag} ${styles.tagSelected}`}>Selected</span> : null}
                </>
              ),
            },
            { key: 'scale', label: 'Scale', value: (row) => scaleLabel(row.scale) },
            { key: 'parameter', label: 'Parameter', value: (row) => parameterLabel(row.parameter) },
            { key: 'estimate', label: 'Estimate', value: (row) => row.estimate, numeric: true, digits: 4 },
            { key: 'se', label: 'Std. error', value: (row) => row.std_error, numeric: true, digits: 4 },
            { key: 'low', label: '95% CI low', value: (row) => row.ci_low, numeric: true, digits: 4 },
            { key: 'high', label: '95% CI high', value: (row) => row.ci_high, numeric: true, digits: 4 },
            { key: 'zero', label: 'Zero in CI', value: (row) => row.zero_in_ci },
            { key: 'reliable', label: 'Interval reliable', value: (row) => row.reliable },
          ]}
          rowKey={(row) => `${row.scale}|${row.model}|${row.parameter}`}
          highlight={(row) => row.selected}
          pageSize={12}
          exportName="cloudcast-retained-coefficients.csv"
        />
        <Provenance files={[data.retained_source]} />
      </Section>

      <DisclosureGroup>
        <Disclosure title="What these intervals do and do not mean">
          <div className={styles.prose}>
            <p>
              Each interval is the estimate plus or minus a <InlineMath tex="t" /> critical value times the standard error from the local covariance matrix of the conditional least-squares fit. It describes the precision of a fitted coefficient under the model assumptions.
            </p>
            <p>
              Prediction intervals would quantify uncertainty in future demand. The research reports point forecasts and rejects residual whiteness.
            </p>
          </div>
        </Disclosure>
      </DisclosureGroup>
    </Sections>
  )
}

function Provenance({ files }: { files: string[] }) {
  return (
    <Disclosure title="Research provenance">
      <ul className={styles.references}>
        {files.map((file) => <li key={file}><code>{file}</code></li>)}
      </ul>
    </Disclosure>
  )
}

function CoefficientCard({ set }: { set: CoefficientSet }) {
  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>{set.label}</h3>
      <p className={styles.note}>{set.purpose}.</p>
      <dl className={`${styles.facts} ${styles.cardFacts}`}>
        <div>
          <dt>Data through</dt>
          <dd>{set.fit_through ? formatUtc(set.fit_through, true) : '—'}</dd>
        </div>
        <div>
          <dt>Minutes in window</dt>
          <dd>{set.fit_minutes === null ? '—' : formatCount(set.fit_minutes)}</dd>
        </div>
        <div>
          <dt>Effective observations</dt>
          <dd>{set.n_effective === null ? '—' : formatCount(set.n_effective)}</dd>
        </div>
        <div>
          <dt>Innovation variance</dt>
          <dd>{fmtSig(set.error_variance, 6)}</dd>
        </div>
        <div>
          <dt>Optimizer status</dt>
          <dd>{set.status ? sentenceCase(set.status) : '—'}</dd>
        </div>
      </dl>
      <DataTable
        label={`${set.label}: estimates`}
        rows={set.parameters}
        columns={[
          { key: 'parameter', label: 'Parameter', value: (row) => parameterLabel(row.parameter), rowHeader: true },
          { key: 'estimate', label: 'Estimate', value: (row) => row.estimate, numeric: true, digits: 4 },
          { key: 'se', label: 'Std. error', value: (row) => row.std_error, numeric: true, digits: 4 },
          { key: 'low', label: '95% CI low', value: (row) => row.ci_low, numeric: true, digits: 4 },
          { key: 'high', label: '95% CI high', value: (row) => row.ci_high, numeric: true, digits: 4 },
        ]}
        rowKey={(row) => row.parameter}
      />
      <DataTable
        label={`${set.label}: covariance`}
        caption="Coefficient covariance matrix"
        rows={set.covariance.parameters.map((name, index) => ({ name, values: set.covariance.values[index] ?? [] }))}
        columns={[
          { key: 'name', label: '', value: (row) => parameterLabel(row.name), rowHeader: true, sortable: false },
          ...set.covariance.parameters.map((name, column) => ({
            key: name,
            label: parameterLabel(name),
            value: (row: { name: string; values: Array<number | null> }) => row.values[column] ?? null,
            render: (row: { name: string; values: Array<number | null> }) => fmtSig(row.values[column], 4),
            numeric: true,
            sortable: false,
          })),
        ]}
        rowKey={(row) => row.name}
      />
      <Provenance files={set.sources} />
    </div>
  )
}

function IntervalChart({ sets }: { sets: CoefficientSet[] }) {
  const palette = useChartTheme()
  const data = useMemo(
    () =>
      (sets[0]?.parameters.map((row) => row.parameter) ?? []).map((name, panel) => ({
        name,
        panel,
        rows: sets.map((set) => ({ set, row: set.parameters.find((item) => item.parameter === name) })),
      })),
    [sets],
  )

  const traces = useMemo(
    () =>
      data.flatMap(({ name, panel, rows }) =>
        rows.map(({ set, row }, index) => ({
          type: 'scatter',
          mode: 'markers',
          name: set.label,
          legendgroup: set.label,
          showlegend: panel === 0,
          x: [row?.estimate ?? null],
          y: [set.label.replace(' coefficients', '')],
          xaxis: panel === 0 ? 'x' : `x${panel + 1}`,
          yaxis: panel === 0 ? 'y' : `y${panel + 1}`,
          marker: { size: 10, color: palette.series[index] },
          error_x: row && row.ci_low !== null && row.ci_high !== null
            ? { type: 'data', symmetric: false, array: [row.ci_high - row.estimate], arrayminus: [row.estimate - row.ci_low], color: palette.series[index], thickness: 1.5, width: 6 }
            : undefined,
          hovertemplate: `${parameterLabel(name)}, ${set.label}<br>%{x:.4f}<extra></extra>`,
        })),
      ),
    [data, palette],
  )

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    const count = Math.max(1, data.length)
    const gap = 0.12
    const width = (1 - gap * (count - 1)) / count
    const layout: Record<string, unknown> = {
      ...base,
      showlegend: true,
      legend: { orientation: 'h', x: 0, y: 1.18, font: base.font },
      margin: { l: 8, r: 16, t: 48, b: 48 },
      shapes: data.map((_, panel) => ({
        type: 'line',
        xref: panel === 0 ? 'x' : `x${panel + 1}`,
        yref: 'paper',
        x0: 0,
        x1: 0,
        y0: 0,
        y1: 1,
        line: { color: palette.muted, width: 1, dash: 'dot' },
      })),
    }
    data.forEach(({ name }, panel) => {
      const suffix = panel === 0 ? '' : String(panel + 1)
      const start = panel * (width + gap)
      layout[`xaxis${suffix}`] = {
        ...base.xaxis,
        domain: [start, start + width],
        anchor: `y${suffix}`,
        zeroline: false,
        nticks: 4,
        title: { ...base.xaxis.title, text: parameterLabel(name) },
      }
      layout[`yaxis${suffix}`] = {
        ...base.yaxis,
        type: 'category',
        anchor: `x${suffix}`,
        showticklabels: panel === 0,
        automargin: true,
      }
    })
    return layout
  }, [data, palette])

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Estimates with 95% intervals</h3>
      <InteractiveChart
        data={traces}
        layout={layout}
        viewKey={`intervals|${palette.canvas}`}
        height={260}
        emptyLabel="No coefficients were saved."
        exportCsv={{
          fileName: 'cloudcast-selected-coefficients.csv',
          headers: ['set', 'parameter', 'estimate', 'std_error', 'ci_low', 'ci_high'],
          rows: () => sets.flatMap((set) => set.parameters.map((row) => [set.label, row.parameter, row.estimate, row.std_error, row.ci_low, row.ci_high])),
          available: true,
        }}
      />
      <p className={styles.caption}>The dotted line in each panel is zero. Each panel has its own scale because θ₁ and Φ₁ differ in size by an order of magnitude.</p>
    </div>
  )
}
