import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { DataTable } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtP, horizonLabel, scaleLabel } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useComparison, useSelection } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { ComparisonResponse, ComparisonRow } from '../../types/api.ts'
import type { SelectionResponse } from '../../types/research.ts'
import { ComparisonTable } from './ComparisonTable.tsx'
import { HORIZONS, modelLabel, relative } from './performance.ts'

export function StrictValidationMode() {
  const query = useComparison('strict_validation', 15)
  return (
    <QueryView query={query} label="Loading strict validation results" title="Strict validation results are unavailable">
      {(data) => <StrictValidation primary={data} />}
    </QueryView>
  )
}

function poolRows(body: ComparisonResponse): ComparisonRow[] {
  return body.rows.filter((row) => row.selection_pool && !row.redundant).sort((a, b) => (a.metrics.RMSE ?? Infinity) - (b.metrics.RMSE ?? Infinity))
}

function StrictValidation({ primary }: { primary: ComparisonResponse }) {
  const [horizon, setHorizon] = useState(15)
  const current = useComparison('strict_validation', horizon)
  const pool = poolRows(primary)
  const reference = primary.reference
  const runnerUp = pool.find((row) => !row.selected)

  return (
    <Sections>
      <Section
        title="Which model did strict validation select?"
        finding={
          reference ? (
            <>
              {primary.selection_model} on the {primary.selection_scale} scale. The rule was fixed in advance: {primary.selection_criterion.charAt(0).toLowerCase() + primary.selection_criterion.slice(1)}. Its 15-minute RMSE was {fmt(reference.selected_rmse)} tokens per minute, {relative(reference.improvement_percent)} {reference.baseline}, the strongest baseline at that horizon.
              {runnerUp ? ` The margin over the next candidate, ${modelLabel(runnerUp)} (${fmt(runnerUp.metrics.RMSE)}), was small.` : ''}
            </>
          ) : (
            primary.selection_criterion
          )
        }
      >
        <SelectionChart pool={pool} reference={reference} />
        <p className={styles.note}>
          Baselines are reference points for judging the candidates; they were never eligible for selection. {primary.note}
        </p>
      </Section>

      <Section title="How do the models compare at each horizon?" finding={<HorizonFinding body={current.data} horizon={horizon} />}>
        <div className={styles.controls}>
          <div className={styles.field}>
            <span>Horizon</span>
            <SegmentedControl
              label="Validation horizon"
              value={String(horizon)}
              options={HORIZONS.map((value) => ({ value: String(value), label: `${value} min` }))}
              onChange={(value) => setHorizon(Number(value))}
            />
          </div>
        </div>
        {current.isError ? <SeriesError onRetry={() => void current.refetch()} /> : null}
        {current.data ? (
          <ComparisonTable
            rows={current.data.rows}
            label={`Strict validation results at ${horizonLabel(horizon)}`}
            caption={`Strict validation, ${horizonLabel(horizon)} ahead: rolling origins on Day 4 with coefficients estimated on Days 1–3. All errors are on the raw token scale, including log-scale models, which are back-transformed without bias correction.`}
            exportName={`cloudcast-strict-validation-h${horizon}.csv`}
            showPool
          />
        ) : null}
      </Section>

      <DisclosureGroup>
        <Disclosure title="Selection details at the 15-minute horizon">
          <SelectionDetails />
        </Disclosure>
      </DisclosureGroup>
    </Sections>
  )
}

function HorizonFinding({ body, horizon }: { body: ComparisonResponse | undefined; horizon: number }) {
  if (!body || body.horizon !== horizon) return <>Loading the {horizonLabel(horizon)} results.</>
  const pool = poolRows(body)
  const rank = pool.findIndex((row) => row.selected) + 1
  const best = pool[0]
  const reference = body.reference
  return (
    <>
      {horizon === body.selection_horizon ? 'This is the selection horizon. ' : 'This horizon was reported but not used for selection. '}
      The selected model ranks {rank} of {pool.length} pool candidates
      {best && !best.selected ? `; the lowest RMSE belongs to ${modelLabel(best)} (${fmt(best.metrics.RMSE)})` : ''}.
      {reference ? ` It has ${relative(reference.improvement_percent)} ${reference.baseline}, the strongest baseline here.` : ''}
    </>
  )
}

function SelectionChart({ pool, reference }: { pool: ComparisonRow[]; reference: ComparisonResponse['reference'] }) {
  const palette = useChartTheme()
  const ordered = useMemo(() => [...pool].reverse(), [pool])
  const labels = ordered.map((row) => modelLabel(row).replace('[1440]', ''))

  const data = useMemo(
    () => [
      {
        type: 'scatter',
        mode: 'markers',
        name: 'Validation RMSE',
        x: ordered.map((row) => row.metrics.RMSE),
        y: labels,
        customdata: ordered.map(modelLabel),
        marker: {
          size: ordered.map((row) => (row.selected ? 12 : 9)),
          color: ordered.map((row) => (row.selected ? palette.series[0] : palette.muted)),
        },
        hovertemplate: '%{customdata}<br>RMSE %{x:,.2f}<extra></extra>',
      },
    ],
    [labels, ordered, palette],
  )

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      showlegend: false,
      margin: { l: 8, r: 16, t: 28, b: 48 },
      xaxis: { ...base.xaxis, nticks: 5, title: { ...base.xaxis.title, text: 'RMSE, tokens per minute (15-minute horizon)' } },
      yaxis: { ...base.yaxis, type: 'category', automargin: true, tickfont: { ...base.yaxis.tickfont, size: 11 } },
      shapes: reference
        ? [{ type: 'line', xref: 'x', yref: 'paper', x0: reference.baseline_rmse, x1: reference.baseline_rmse, y0: 0, y1: 1, line: { color: palette.series[3], width: 1.5, dash: 'dash' } }]
        : [],
      annotations: reference
        ? [{ x: reference.baseline_rmse, y: 1, xref: 'x', yref: 'paper', yanchor: 'bottom', showarrow: false, text: `${reference.baseline} ${fmt(reference.baseline_rmse, 0)}`, font: { ...base.font, size: 11 } }]
        : [],
    }
  }, [palette, reference])

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>The nine candidates at the selection horizon</h3>
      <InteractiveChart
        data={data}
        layout={layout}
        viewKey={`selection|${palette.canvas}`}
        height={380}
        emptyLabel="No candidate results were saved."
        exportCsv={{
          fileName: 'cloudcast-selection-pool-h15.csv',
          headers: ['model', 'scale', 'rmse', 'selected'],
          rows: () => pool.map((row) => [row.display_name, row.scale, row.metrics.RMSE, row.selected ? 'true' : 'false']),
          available: pool.length > 0,
        }}
      />
      <p className={styles.caption}>
        Points show strict Day 4 RMSE at 15 minutes; the highlighted point is the selected model. Seasonal terms use a 1,440-minute period. The dashed line marks the strongest baseline. The axis does not start at zero, so small gaps look larger than they are.
      </p>
    </div>
  )
}

function SelectionDetails() {
  const query = useSelection()
  return (
    <QueryView query={query} label="Loading selection details" title="Selection details are unavailable">
      {(data) => <SelectionTables data={data} />}
    </QueryView>
  )
}

function SelectionTables({ data }: { data: SelectionResponse }) {
  return (
    <div className={styles.section}>
      <p className={styles.note}>
        Test-day metrics used in selection: {data.test_metrics_used === false ? 'no' : data.test_metrics_used ? 'yes' : 'not recorded'}. Day 4 was also used while refining the models, so these validation gaps are descriptive rather than an independent test. Positive improvement means lower RMSE than the named baseline.
      </p>
      <DataTable
        label="Fifteen-minute validation results with residual whiteness"
        caption="Strict Day 4 validation at 15 minutes. Q(60) p-values test whether residual autocorrelation up to lag 60 is zero; small values mean the residuals are not white."
        rows={data.rows}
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
          { key: 'eligible', label: 'In pool', value: (row) => row.eligible },
          { key: 'rmse', label: 'RMSE', value: (row) => row.RMSE, numeric: true },
          { key: 'improvement', label: 'vs best baseline (%)', value: (row) => row.improvement_vs_best_baseline_percent, numeric: true, digits: 3 },
          { key: 'q_train', label: 'Training Q(60) p', value: (row) => row.training_Q60_p, numeric: true, render: (row) => fmtP(row.training_Q60_p) },
          { key: 'q_val', label: 'Validation Q(60) p', value: (row) => row.validation_Q60_p, numeric: true, render: (row) => fmtP(row.validation_Q60_p) },
        ]}
        rowKey={(row) => `${row.model}|${row.scale}`}
        initialSort={{ key: 'rmse', direction: 'ascending' }}
        highlight={(row) => row.selected}
      />
      <DataTable
        label="Improvement of each candidate over each baseline"
        caption="Percentage reduction in 15-minute strict validation RMSE relative to each baseline."
        rows={data.improvement_matrix.rows}
        columns={[
          { key: 'model', label: 'Model', value: (row) => `${row.model} · ${scaleLabel(row.scale)}`, rowHeader: true },
          { key: 'rmse', label: 'RMSE', value: (row) => row.RMSE, numeric: true },
          ...data.improvement_matrix.baselines.map((baseline) => ({
            key: baseline,
            label: baseline,
            value: (row: SelectionResponse['improvement_matrix']['rows'][number]) => row.improvements[baseline] ?? null,
            numeric: true,
            digits: 2,
          })),
        ]}
        rowKey={(row) => `${row.model}|${row.scale}`}
        initialSort={{ key: 'rmse', direction: 'ascending' }}
        exportName="cloudcast-improvement-matrix-h15.csv"
      />
    </div>
  )
}
