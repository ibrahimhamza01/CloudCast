import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { axisRef, minuteAxis, minuteIso, stackedLayout } from '../../components/research/charts.ts'
import { DataTable, type Column } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useDecomposition } from '../../services/queries.ts'
import type { DecompositionResponse, DecompositionStrength } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'

const ADDITIVE = String.raw`y_t=T_t+S_t+R_t`
const LOG_SCALE = String.raw`\log(1+y_t)=T_t+S_t+R_t\quad\Longleftrightarrow\quad 1+y_t=e^{T_t}\,e^{S_t}\,e^{R_t}`
const STRENGTH = String.raw`F_T=\max\!\left(0,\ 1-\frac{\operatorname{Var}(R_t)}{\operatorname{Var}(T_t+R_t)}\right),\qquad F_S=\max\!\left(0,\ 1-\frac{\operatorname{Var}(R_t)}{\operatorname{Var}(S_t+R_t)}\right)`

type Method = 'additive' | 'log'

export function DecompositionTab() {
  const [method, setMethod] = useState<Method>('additive')
  const query = useDecomposition(method)
  return (
    <QueryView query={query} label="Loading the decomposition" title="The decomposition is unavailable">
      {(data) => <Decomposition data={data} method={method} onMethod={setMethod} loading={query.isPlaceholderData} />}
    </QueryView>
  )
}

function Decomposition({ data, method, onMethod, loading }: { data: DecompositionResponse; method: Method; onMethod: (value: Method) => void; loading: boolean }) {
  const additive = data.strengths.find((row) => row.method === 'additive')
  const log = data.strengths.find((row) => row.method === 'log')

  const columns: Array<Column<DecompositionStrength>> = [
    { key: 'method', label: 'Decomposition', value: (row) => row.label, rowHeader: true },
    { key: 'trend', label: 'Trend strength', value: (row) => row.trend_strength, numeric: true, digits: 3 },
    { key: 'seasonal', label: 'Seasonal strength', value: (row) => row.seasonal_strength, numeric: true, digits: 3 },
    { key: 'cv', label: 'Residual variance CV', value: (row) => row.residual_rolling_variance_cv, numeric: true, digits: 3 },
    {
      key: 'units', label: 'Residual units',
      value: (row) => (row.residual_units === 'generated_tokens' ? 'Generated tokens per minute' : 'Log scale'),
      render: (row) => (row.residual_units === 'generated_tokens' ? 'Generated tokens per minute' : <InlineMath tex={String.raw`\log(1+y_t)`} />),
    },
  ]

  return (
    <Sections>
      <Section
        title="How much of the variation is trend and daily seasonality?"
        finding={
          additive && log ? (
            <>
              Both are substantial. A robust STL decomposition with a {formatCount(data.period)}-minute daily period gives a trend strength of {fmt(additive.trend_strength, 2)} and a seasonal strength of {fmt(additive.seasonal_strength, 2)} on the raw scale, and {fmt(log.trend_strength, 2)} and {fmt(log.seasonal_strength, 2)} on the log scale. These describe the full five-day series; they are not measures of forecast accuracy.
            </>
          ) : null
        }
      >
        <ComponentsFigure data={data} method={method} onMethod={onMethod} loading={loading} />
        <DataTable label="Decomposition strength" rows={data.strengths} columns={columns} rowKey={(row) => row.method} />
        <p className={styles.note}>
          Strengths range from 0 to 1 and compare the size of the residual with the size of each component. Higher values mean the component dominates the remainder. The residual variance CV measures how much the residual’s rolling one-day variance changes over time; it was lower on the log scale ({log ? fmt(log.residual_rolling_variance_cv, 3) : '—'} against {additive ? fmt(additive.residual_rolling_variance_cv, 3) : '—'}), meaning the log transform evens out level-dependent swings. Neither number ranks the two decompositions as forecasting methods.
        </p>
      </Section>

      <DisclosureGroup>
        <Disclosure title="How the decompositions are defined">
          <div className={styles.equations}>
            <p>The additive decomposition splits the raw series into trend, seasonal, and remainder parts measured in generated tokens per minute.</p>
            <BlockMath tex={ADDITIVE} />
            <p>
              The log-scale decomposition applies the same split to log(1 + y). Its components add on the log scale and multiply on the original scale, so its seasonal component is a proportional daily pattern and its residual is unitless on the log scale. Residuals from the two decompositions are therefore in different units and cannot be compared directly.
            </p>
            <BlockMath tex={LOG_SCALE} />
            <p>Component strength follows the variance-ratio definition used in the research:</p>
            <BlockMath tex={STRENGTH} />
            <p>
              Both decompositions use STL with robust weights and a period of {formatCount(data.period)} minutes, fitted once to all {formatCount(data.length)} minutes. Because the fit sees every day, including the test day, it is a description of the data, not an out-of-sample result.
            </p>
          </div>
        </Disclosure>
      </DisclosureGroup>
    </Sections>
  )
}

function ComponentsFigure({ data, method, onMethod, loading }: { data: DecompositionResponse; method: Method; onMethod: (value: Method) => void; loading: boolean }) {
  const palette = useChartTheme()
  const axis = useMemo(() => minuteAxis(data.start, data.length, data.step_seconds), [data.length, data.start, data.step_seconds])
  const unit = data.method === 'additive' ? 'tokens/min' : 'Log scale'
  const panels = useMemo(
    () => [
      { key: 'observed' as const, title: data.method === 'additive' ? 'Observed' : 'Observed (log scale)', color: palette.observed },
      { key: 'trend' as const, title: 'Trend', color: palette.series[0] },
      { key: 'seasonal' as const, title: 'Seasonal', color: palette.series[4] },
      { key: 'residual' as const, title: 'Residual', color: palette.series[3] },
    ],
    [data.method, palette],
  )

  const traces = useMemo(
    () =>
      panels.map((panel, index) => ({
        type: 'scatter',
        mode: 'lines',
        name: panel.title,
        x: axis.times,
        y: data.components[panel.key],
        yaxis: axisRef(index),
        customdata: axis.labels,
        hovertemplate: `%{customdata}<br>${panel.title} %{y:,.6~g} ${unit}<extra></extra>`,
        line: { color: panel.color, width: index === 0 ? 1 : 1.3 },
      })),
    [axis, data.components, panels, unit],
  )

  const layout = useMemo(() => stackedLayout(palette, panels.map((panel) => panel.title), { gap: 0.05 }), [palette, panels])

  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>STL components, {data.method === 'additive' ? 'additive (raw scale)' : 'log scale'}</h3>
      <InteractiveChart
        data={traces}
        layout={layout}
        viewKey={`${data.method}|${palette.canvas}`}
        height={640}
        emptyLabel="The decomposition is unavailable."
        exportCsv={{
          fileName: `cloudcast-stl-${data.method}.csv`,
          headers: ['minute_utc', 'observed', 'trend', 'seasonal', 'residual'],
          rows: () =>
            data.components.observed.map((value, index) => [
              minuteIso(data.start, index, data.step_seconds),
              value,
              data.components.trend[index],
              data.components.seasonal[index],
              data.components.residual[index],
            ]),
          available: !loading,
        }}
        toolbar={
          <SegmentedControl
            label="Decomposition"
            value={method}
            options={[
              { value: 'additive', label: 'Additive' },
              { value: 'log', label: 'Log scale' },
            ]}
            onChange={(value) => onMethod(value as Method)}
          />
        }
      />
      <p className={styles.caption} aria-live="polite">
        {loading ? 'Loading the selected decomposition. ' : ''}
        {data.method === 'additive'
          ? 'All four panels are in generated tokens per minute and sum to the observed series.'
          : 'All four panels are on the log(1 + tokens per minute) scale and sum to the logged series. A seasonal value of 0.1 means demand about 10.5% above the trend at that time of day.'}{' '}
        The panels share one time axis, so zooming one zooms all.
      </p>
    </div>
  )
}
