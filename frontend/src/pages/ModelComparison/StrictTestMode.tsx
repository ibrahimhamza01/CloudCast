import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { DataTable } from '../../components/research/DataTable.tsx'
import { fmt, fmtSigned, horizonLabel } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { LoadingState } from '../../components/ui/LoadingState.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useComparison } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { ComparisonReference, ComparisonResponse } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { ComparisonTable } from './ComparisonTable.tsx'
import { HORIZONS, modelLabel, relative } from './performance.ts'

const PROTOCOL = 'strict_test_rolling'

type HorizonReference = ComparisonReference & { horizon: number }

export function StrictTestMode() {
  const queries = [
    useComparison(PROTOCOL, HORIZONS[0]),
    useComparison(PROTOCOL, HORIZONS[1]),
    useComparison(PROTOCOL, HORIZONS[2]),
    useComparison(PROTOCOL, HORIZONS[3]),
  ]
  if (queries.some((query) => query.isPending)) return <LoadingState label="Loading test-day results" />
  const failed = queries.find((query) => query.isError)
  if (failed) {
    return (
      <ErrorState
        title="Test-day results are unavailable"
        message="The rolling-origin test results could not be loaded."
        onRetry={() => queries.forEach((query) => void query.refetch())}
      />
    )
  }
  return <StrictTest bodies={queries.map((query) => query.data as ComparisonResponse)} />
}

function StrictTest({ bodies }: { bodies: ComparisonResponse[] }) {
  const references: HorizonReference[] = bodies.flatMap((body) => (body.reference ? [{ ...body.reference, horizon: body.horizon }] : []))
  const favorable = references.filter((row) => row.improvement_percent >= 0)
  const unfavorable = references.filter((row) => row.improvement_percent < 0)

  return (
    <Sections>
      <Section
        title="Did the selected model beat its reference on the test day?"
        finding={
          <>
            {unfavorable.length === 0 ? 'Yes, at every horizon. ' : favorable.length === 0 ? 'No. ' : 'At short horizons only. '}
            {favorable.length
              ? `On Day 5, the selected SARIMA had ${favorable.map((row) => `${fmt(row.improvement_percent)}% lower RMSE at ${row.horizon} min`).join(', ')}, each against ${[...new Set(favorable.map((row) => row.baseline))].join(' or ')}. `
              : ''}
            {unfavorable.map((row) => `At ${horizonLabel(row.horizon)} the reference was ${row.baseline}, and the selected model had ${relative(row.improvement_percent)} it. `).join('')}
            Each reference is the baseline that scored best on validation at that horizon, fixed before the test day was scored.
          </>
        }
      >
        <ReferenceChart references={references} />
        <DataTable
          label="Selected model against its validation-chosen reference"
          caption="Strict rolling-origin test on Day 5. Improvement is the percentage reduction in RMSE relative to the reference; negative means the selected model was worse."
          rows={references}
          columns={[
            { key: 'horizon', label: 'Horizon', value: (row) => row.horizon, rowHeader: true, render: (row) => horizonLabel(row.horizon) },
            { key: 'n', label: 'n', value: (row) => row.n, numeric: true, render: (row) => (row.n === null ? '—' : formatCount(row.n)) },
            { key: 'selected', label: 'Selected SARIMA RMSE', value: (row) => row.selected_rmse, numeric: true },
            { key: 'baseline', label: 'Reference', value: (row) => row.baseline },
            { key: 'reference', label: 'Reference RMSE', value: (row) => row.baseline_rmse, numeric: true },
            {
              key: 'improvement',
              label: 'Improvement (%)',
              value: (row) => row.improvement_percent,
              numeric: true,
              render: (row) => <span className={row.improvement_percent < 0 ? styles.negative : styles.positive}>{fmtSigned(row.improvement_percent)}</span>,
            },
          ]}
          rowKey={(row) => String(row.horizon)}
          exportName="cloudcast-strict-test-reference.csv"
        />
        <p className={styles.note}>{bodies[0]?.note}</p>
      </Section>

      <AllModels bodies={bodies} />
    </Sections>
  )
}

function AllModels({ bodies }: { bodies: ComparisonResponse[] }) {
  const [horizon, setHorizon] = useState(15)
  const body = bodies.find((item) => item.horizon === horizon)
  const rows = body?.rows.filter((row) => !row.redundant && row.metrics.RMSE !== null) ?? []
  const ordered = [...rows].sort((a, b) => (a.metrics.RMSE ?? Infinity) - (b.metrics.RMSE ?? Infinity))
  const best = ordered[0]
  const selected = rows.find((row) => row.selected)

  return (
    <Section
      title="Which model had the lowest test error?"
      finding={
        best && selected ? (
          <>
            {best.selected
              ? `At ${horizonLabel(horizon)} the selected SARIMA had the lowest test RMSE (${fmt(selected.metrics.RMSE)}).`
              : `At ${horizonLabel(horizon)} the lowest test RMSE belongs to ${modelLabel(best)}, a ${best.role === 'comparator' ? 'comparator' : best.role} that was not eligible for selection (${fmt(best.metrics.RMSE)}, against ${fmt(selected.metrics.RMSE)} for the selected SARIMA).`}{' '}
            The test is retrospective: the model was fixed before Day 5 was scored and is not reselected here, because choosing whichever model scores best on the test day would turn the test into another validation round.
          </>
        ) : (
          'No test results were saved for this horizon.'
        )
      }
    >
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Horizon</span>
          <SegmentedControl
            label="Test horizon"
            value={String(horizon)}
            options={HORIZONS.map((value) => ({ value: String(value), label: `${value} min` }))}
            onChange={(value) => setHorizon(Number(value))}
          />
        </div>
      </div>
      {body ? (
        <ComparisonTable
          rows={body.rows}
          label={`Strict rolling-origin test results at ${horizonLabel(horizon)}`}
          caption={`Strict rolling-origin test, ${horizonLabel(horizon)} ahead: every Day 5 origin, coefficients refit on Days 1–4. Raw token scale.`}
          exportName={`cloudcast-strict-test-h${horizon}.csv`}
        />
      ) : null}
    </Section>
  )
}

function ReferenceChart({ references }: { references: HorizonReference[] }) {
  const palette = useChartTheme()
  const labels = references.map((row) => horizonLabel(row.horizon))

  const data = useMemo(
    () => [
      {
        type: 'bar',
        name: 'Selected SARIMA',
        x: labels,
        y: references.map((row) => row.selected_rmse),
        marker: { color: palette.series[0] },
        hovertemplate: '%{x}<br>Selected SARIMA %{y:,.2f}<extra></extra>',
      },
      {
        type: 'bar',
        name: 'Validation-chosen reference',
        x: labels,
        y: references.map((row) => row.baseline_rmse),
        customdata: references.map((row) => row.baseline),
        marker: { color: palette.muted },
        hovertemplate: '%{x}<br>%{customdata} %{y:,.2f}<extra></extra>',
      },
    ],
    [labels, palette, references],
  )

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      barmode: 'group',
      bargap: 0.3,
      showlegend: true,
      legend: { orientation: 'h', x: 0, y: 1.12, font: base.font },
      margin: { l: 72, r: 12, t: 36, b: 48 },
      xaxis: { ...base.xaxis, type: 'category', title: { ...base.xaxis.title, text: 'Forecast horizon' } },
      yaxis: { ...base.yaxis, rangemode: 'tozero', title: { ...base.yaxis.title, text: 'Test RMSE, tokens per minute' } },
    }
  }, [palette])

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Day 5 RMSE by horizon</h3>
      <InteractiveChart
        data={data}
        layout={layout}
        viewKey={`strict-test|${palette.canvas}`}
        height={340}
        emptyLabel="No test results were saved."
        exportCsv={{
          fileName: 'cloudcast-strict-test-by-horizon.csv',
          headers: ['horizon_minutes', 'selected_rmse', 'reference', 'reference_rmse', 'improvement_percent'],
          rows: () => references.map((row) => [row.horizon, row.selected_rmse, row.baseline, row.baseline_rmse, row.improvement_percent]),
          available: references.length > 0,
        }}
      />
      <p className={styles.caption}>
        Reference by horizon: {references.map((row) => `${row.baseline} at ${row.horizon} min`).join(', ')}.
      </p>
    </div>
  )
}
