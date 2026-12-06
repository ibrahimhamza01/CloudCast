import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { axisRef, minuteAxis, minuteIso, stackedLayout } from '../../components/research/charts.ts'
import { DataTable, type Column } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtP, phraseP } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import { useStationarity, useStationaritySeries } from '../../services/queries.ts'
import type { AssessmentRow, IdentificationCheck, StationarityResponse } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { formatSpan, toPlotDate } from '../../utils/time.ts'

const ADF_EQUATION = String.raw`\Delta y_t=\alpha+\gamma\,y_{t-1}+\sum_{i=1}^{p}\delta_i\,\Delta y_{t-i}+\varepsilon_t,\qquad H_0:\gamma=0\ \text{(unit root)}`
const KPSS_EQUATION = String.raw`\eta=\frac{1}{T^{2}\,\hat{\sigma}^{2}_{\infty}}\sum_{t=1}^{T}S_t^{2},\qquad S_t=\sum_{s=1}^{t}\hat{e}_s,\qquad H_0:\ \text{level stationary}`

function conclusion(row: AssessmentRow): string {
  if (row.adf_rejects_unit_root && !row.kpss_rejects_stationarity) return 'Both support stationarity'
  if (!row.adf_rejects_unit_root && row.kpss_rejects_stationarity) return 'Both indicate nonstationarity'
  if (row.adf_rejects_unit_root && row.kpss_rejects_stationarity) return 'Conflicting results'
  return 'Neither test rejects'
}

export function StationarityTab() {
  const query = useStationarity()
  return (
    <QueryView query={query} label="Loading stationarity tests" title="Stationarity results are unavailable">
      {(data) => <Stationarity data={data} />}
    </QueryView>
  )
}

function Stationarity({ data }: { data: StationarityResponse }) {
  const [transformation, setTransformation] = useState('raw')
  const rows = Object.fromEntries(data.assessment.map((row) => [row.key, row]))
  const raw = rows.raw
  const diff = rows.diff
  const logDiff = rows.log_diff
  const seasonal = rows.seasonal_diff
  const assessment = data.samples.assessment
  const identification = data.samples.identification

  const columns: Array<Column<AssessmentRow>> = [
    { key: 'transformation', label: 'Transformation', value: (row) => row.label, rowHeader: true },
    { key: 'n', label: 'n', value: (row) => row.observations, numeric: true, render: (row) => formatCount(row.observations) },
    { key: 'adf_statistic', label: 'ADF statistic', value: (row) => row.adf_statistic, numeric: true, digits: 3 },
    { key: 'adf_p', label: 'ADF p', value: (row) => row.adf_p_value, numeric: true, render: (row) => fmtP(row.adf_p_value) },
    { key: 'adf_lags', label: 'ADF lags', value: (row) => row.adf_lags, numeric: true, digits: 0 },
    { key: 'kpss_statistic', label: 'KPSS statistic', value: (row) => row.kpss_statistic, numeric: true, digits: 3 },
    { key: 'kpss_p', label: 'KPSS p', value: (row) => row.kpss_p_value, numeric: true, render: (row) => fmtP(row.kpss_p_value, row.kpss_p_relation) },
    { key: 'kpss_lags', label: 'KPSS lags', value: (row) => row.kpss_lags, numeric: true, digits: 0 },
    { key: 'conclusion', label: 'At the 5% level', value: conclusion },
  ]

  const identificationColumns: Array<Column<IdentificationCheck>> = [
    { key: 'series', label: 'Series', value: (row) => row.label, rowHeader: true },
    { key: 'n', label: 'n', value: (row) => row.observations, numeric: true, render: (row) => formatCount(row.observations) },
    { key: 'adf_statistic', label: 'ADF statistic', value: (row) => row.adf_statistic, numeric: true, digits: 3 },
    { key: 'adf_p', label: 'ADF p', value: (row) => row.adf_p_value, numeric: true, render: (row) => fmtP(row.adf_p_value) },
    { key: 'adf_lags', label: 'ADF lags', value: (row) => row.adf_lags, numeric: true, digits: 0 },
    { key: 'kpss_statistic', label: 'KPSS statistic', value: (row) => row.kpss_statistic, numeric: true, digits: 3 },
    { key: 'kpss_p', label: 'KPSS p', value: (row) => row.kpss_p_value, numeric: true, render: (row) => fmtP(row.kpss_p_value, row.kpss_p_relation) },
    { key: 'status', label: 'At the 5% level', value: (row) => row.status.charAt(0).toUpperCase() + row.status.slice(1) },
  ]

  return (
    <Sections>
      <Section
        title="Does generated-token demand have a stable mean and variance?"
        finding={
          raw && diff && logDiff ? (
            <>
              Not in its raw form. On the Days 1–4 sample of {formatCount(raw.observations)} minutes, the ADF test cannot reject a unit root ({phraseP(raw.adf_p_value)}) and the KPSS test rejects stationarity ({phraseP(raw.kpss_p_value, raw.kpss_p_relation)}).
              After a first difference, on the raw or log scale, both tests support stationarity: ADF rejects a unit root ({phraseP(diff.adf_p_value)} raw, {phraseP(logDiff.adf_p_value)} log) and KPSS no longer rejects ({phraseP(diff.kpss_p_value, diff.kpss_p_relation)}).
              {seasonal ? ` A daily seasonal difference alone is not enough (ADF ${phraseP(seasonal.adf_p_value)}).` : ''}
            </>
          ) : (
            'The saved test table does not contain every transformation.'
          )
        }
      >
        <SeriesFigure data={data} transformation={transformation} onTransformation={setTransformation} />
        <DataTable
          label="Stationarity tests on the Days 1–4 sample"
          caption={`${assessment.label}, ${formatCount(assessment.rows)} minutes (${formatSpan(assessment.start, assessment.end)}). Differencing shortens each series by the differencing lag.`}
          rows={data.assessment}
          columns={columns}
          rowKey={(row) => row.key}
          highlight={(row) => row.key === data.selected_candidate}
          exportName="cloudcast-stationarity-tests.csv"
        />
        <p className={styles.note}>
          The highlighted log first difference was recorded as the candidate transformation. The selected forecasting model is a SARIMA fitted to the raw series, whose single regular difference plays the same role; log-scale models were evaluated as alternatives, not used for the published forecast.
        </p>
      </Section>

      <Section
        title="Do the identification checks on Days 1–3 agree?"
        finding={`Yes. Order identification used a shorter sample of ${formatCount(identification.rows)} minutes, so it was tested again on its own. The same pattern holds: levels and daily seasonal differences are nonstationary, and any series with a regular first difference supports stationarity.`}
      >
        <DataTable
          label="Stationarity checks on the identification sample"
          caption={`${identification.label}, ${formatCount(identification.rows)} minutes (${formatSpan(identification.start, identification.end)}). These are a separate run from the table above and are not pooled with it.`}
          rows={data.identification}
          columns={identificationColumns}
          rowKey={(row) => row.key}
          exportName="cloudcast-identification-stationarity.csv"
        />
      </Section>

      <DisclosureGroup>
        <Disclosure title="How to read ADF and KPSS together">
          <div className={styles.equations}>
            <p>
              The augmented Dickey–Fuller test starts with a unit-root null hypothesis. A small <InlineMath tex="p" />-value is evidence against that hypothesis.
            </p>
            <BlockMath tex={ADF_EQUATION} />
            <p>
              KPSS starts with a level-stationarity null hypothesis. A small <InlineMath tex="p" />-value is evidence against it. Failure to reject either null is inconclusive. Here, ADF rejection alongside KPSS non-rejection supports using the differenced series for exploratory identification.
            </p>
            <BlockMath tex={KPSS_EQUATION} />
            <p>
              On the Days 1–4 sample, ADF used a constant with the lag order chosen by AIC; on the Days 1–3 sample, the same with at most 30 lags. KPSS used a constant and an automatic bandwidth in both runs.
            </p>
          </div>
        </Disclosure>
        <Disclosure title="Why some KPSS p-values are bounds">
          <div className={styles.prose}>
            <p>
              KPSS p-values are read from a published table of critical values that covers only {data.kpss_table_bounds[0].toFixed(2)} to {data.kpss_table_bounds[1].toFixed(2)}. When the statistic falls outside that range the software reports the edge value, so {data.kpss_table_bounds[0].toFixed(2)} means the true p-value is at most {data.kpss_table_bounds[0].toFixed(2)}, and {data.kpss_table_bounds[1].toFixed(2)} means it is at least {data.kpss_table_bounds[1].toFixed(2)}. The tables show these as ≤ and ≥.
            </p>
          </div>
        </Disclosure>
      </DisclosureGroup>
    </Sections>
  )
}

function SeriesFigure({ data, transformation, onTransformation }: { data: StationarityResponse; transformation: string; onTransformation: (value: string) => void }) {
  const palette = useChartTheme()
  const query = useStationaritySeries(transformation)
  const series = query.data
  const axis = useMemo(() => (series ? minuteAxis(series.start, series.length, series.step_seconds) : null), [series])

  const traces = useMemo(() => {
    if (!series || !axis) return []
    const lines = [
      { values: series.values, color: palette.observed, width: 1, name: series.label },
      { values: series.rolling_mean, color: palette.series[0], width: 1.6, name: 'Rolling mean' },
      { values: series.rolling_variance, color: palette.series[3], width: 1.6, name: 'Rolling variance' },
    ]
    return lines.map((line, index) => ({
      type: 'scatter',
      mode: 'lines',
      name: line.name,
      x: axis.times,
      y: line.values,
      yaxis: axisRef(index),
      customdata: axis.labels,
      hovertemplate: `%{customdata}<br>${line.name} %{y:,.6~g}<extra></extra>`,
      line: { color: line.color, width: line.width },
    }))
  }, [axis, palette, series])

  const layout = useMemo(() => {
    const base = stackedLayout(palette, ['Value', 'Rolling mean', 'Rolling variance'])
    if (!series) return base
    const cut = toPlotDate(minuteIso(series.start, series.assessment_rows, series.step_seconds))
    const end = toPlotDate(minuteIso(series.start, series.length, series.step_seconds))
    return {
      ...base,
      shapes: [
        { type: 'rect', xref: 'x', yref: 'paper', x0: cut, x1: end, y0: 0, y1: 1, fillcolor: palette.partitions.test, opacity: palette.partitionOpacity, line: { width: 0 }, layer: 'below' },
        { type: 'line', xref: 'x', yref: 'paper', x0: cut, x1: cut, y0: 0, y1: 1, line: { color: palette.grid, width: 1 } },
      ],
      annotations: [
        {
          x: cut, y: 1, xref: 'x', yref: 'paper', xanchor: 'left', yanchor: 'top', xshift: 4,
          text: 'Day 5 · not used in the tests', showarrow: false, font: { ...base.font, size: 11 },
        },
      ],
    }
  }, [palette, series])

  const options = data.transformations.map((item) => ({ value: item.key, label: item.label }))

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Series with {formatCount(data.rolling_window)}-minute rolling mean and variance</h3>
      {query.isError ? <SeriesError onRetry={() => void query.refetch()} /> : null}
      <InteractiveChart
        data={traces}
        layout={layout}
        viewKey={`${transformation}|${palette.canvas}`}
        height={560}
        emptyLabel={query.isPending ? 'Loading the series.' : 'This series is unavailable.'}
        exportCsv={{
          fileName: `cloudcast-stationarity-${series?.transformation ?? transformation}.csv`,
          headers: ['minute_utc', 'value', 'rolling_mean', 'rolling_variance'],
          rows: () =>
            series
              ? series.values.map((value, index) => [minuteIso(series.start, index, series.step_seconds), value, series.rolling_mean[index], series.rolling_variance[index]])
              : [],
          available: Boolean(series) && !query.isPlaceholderData,
        }}
        toolbar={
          <Select
            label="Transformation"
            id="stationarity-transformation"
            value={transformation}
            options={options}
            onChange={(event) => onTransformation(event.target.value)}
          />
        }
      />
      <p className={styles.caption} aria-live="polite">
        {query.isPlaceholderData ? 'Loading the selected transformation. ' : ''}
        {series ? `Showing ${series.label.toLowerCase()} in ${series.unit}. ` : ''}
        The rolling statistics use a trailing {formatCount(data.rolling_window)}-minute window, so they start one day into the series (or one day after the first defined difference).         A stable mean and variance across the panels is what stationarity looks like; the formal tests use only the first {formatCount(data.samples.assessment.rows)} of the {series ? fmt(series.length, 0) : '7,200'} minutes shown.
      </p>
    </div>
  )
}
