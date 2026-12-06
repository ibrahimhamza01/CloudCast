import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { DataTable, type Column } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtSig } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useFeatures } from '../../services/queries.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { FeaturesResponse } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'

const VIF = String.raw`\operatorname{VIF}_j=\frac{1}{1-R_j^{2}}`
const HORIZONS = [1, 15, 30, 60]

type Method = 'correlation' | 'vif' | 'backward' | 'pca'

const METHOD_NOTES: Record<Method, string> = {
  correlation: 'Correlation of each candidate predictor with the target h minutes ahead, on the fitting rows. A screening step only; it ignores overlap between predictors.',
  vif: 'Predictors were removed one at a time, largest variance inflation factor first, until every remaining factor was below the limit.',
  backward: 'Starting from all twelve predictors, the least significant term was dropped while its OLS p-value exceeded 0.05. These p-values are exploratory because the errors are autocorrelated.',
  pca: 'Loadings of the twelve standardized predictors on the leading principal components. Components are combinations of predictors, so they trade interpretability for less redundancy.',
}

function featureLabel(name: string): string {
  const lag = /^y_lag_(\d+)$/.exec(name)
  if (lag) return `Generated tokens, ${Number(lag[1]).toLocaleString('en-US')} min earlier`
  const pc = /^PC_?(\d+)$/.exec(name)
  if (pc) return `Principal component ${pc[1]}`
  const labels: Record<string, string> = {
    y_now: 'Generated tokens, current minute',
    code_request_count_now: 'Code requests, current minute',
    conversation_request_count_now: 'Conversation requests, current minute',
    code_context_tokens_now: 'Code context tokens, current minute',
    conversation_context_tokens_now: 'Conversation context tokens, current minute',
    target_tod_sin: 'Time of day of the target (sine)',
    target_tod_cos: 'Time of day of the target (cosine)',
    total_request_count: 'Total requests',
    total_context_tokens: 'Total context tokens',
    total_generated_tokens: 'Total generated tokens',
    total_tokens: 'Total tokens',
  }
  return labels[name] ?? name
}

function Feature({ name }: { name: string }) {
  return (
    <span>
      {featureLabel(name)} <code className={styles.muted}>{name}</code>
    </span>
  )
}

export function FeaturesTab() {
  const query = useFeatures()
  return (
    <QueryView query={query} label="Loading feature selection" title="Feature selection results are unavailable">
      {(data) => <Features data={data} />}
    </QueryView>
  )
}

function Features({ data }: { data: FeaturesResponse }) {
  const [method, setMethod] = useState<Method>('vif')
  const [horizon, setHorizon] = useState(15)
  const firstVif = data.vif_initial.filter((row) => row.horizon === 1).sort((a, b) => b.VIF - a.VIF)[0]
  const components95 = data.pca_variance.find((row) => row.cumulative_variance >= 0.95)
  const second = data.pca_variance.find((row) => row.component === 2)
  const identities = data.identities.length
  const exact = data.identities.every((row) => row.max_absolute_difference === 0)

  return (
    <Sections>
      <p className={styles.note}>
        <strong>Evaluation design.</strong> {data.protocol_note}
      </p>

      <Section
        title="Which workload variables are redundant?"
        finding={
          <>
            {identities} of the {data.raw_input_column_count} raw columns are exact sums of others{exact ? ' (the totals equal their service components to the last token)' : ''}, so the standardized raw matrix has rank {data.raw_standardized_rank}, not {data.raw_input_column_count}.
            {firstVif ? ` Among the twelve candidate predictors, the largest variance inflation factor was ${fmt(firstVif.VIF, 1)} (${featureLabel(firstVif.feature).toLowerCase()}), far above the limit of ${fmt(data.vif_limit, 0)}.` : ''}
          </>
        }
      >
        <div className={styles.pair}>
          <SingularValues data={data} />
          <div className={styles.figure}>
            <h3 className={styles.figureTitle}>Accounting identities checked</h3>
            <DataTable
              label="Accounting identities"
              rows={data.identities}
              columns={[
                { key: 'identity', label: 'Total column', value: (row) => featureLabel(row.identity_checked), rowHeader: true },
                { key: 'difference', label: 'Largest difference from the sum of parts', value: (row) => row.max_absolute_difference, numeric: true, render: (row) => fmtSig(row.max_absolute_difference) },
              ]}
              rowKey={(row) => row.identity_checked}
            />
            <p className={styles.caption}>A difference of zero means the total adds no information beyond its components.</p>
          </div>
        </div>
      </Section>

      <Section
        title="How much information do the candidate predictors share?"
        finding={
          components95 && second ? (
            <>
              Most of it. On the one-minute design, {components95.component} principal components explain {fmt(components95.cumulative_variance * 100, 1)}% of the variance of the twelve standardized predictors, and the first two explain {fmt(second.cumulative_variance * 100, 1)}%. Variance explained describes the predictors, not forecast accuracy.
            </>
          ) : null
        }
      >
        <PcaFigure data={data} />
      </Section>

      <Section
        title="Which features were kept for each horizon?"
        finding={`Rule: ${data.selection_rule}. Result: ${data.selected
          .map((row) => `${row.selected_model} at ${row.horizon} min (${row.n_features} features)`)
          .join(', ')}. These specifications are the regression comparators evaluated later; they were not part of the pool that selected the forecasting model.`}
      >
        <DataTable
          label="Selected feature sets"
          caption="Validation RMSE in generated tokens per minute, target-aligned Day 4 design."
          rows={data.selected}
          columns={[
            { key: 'horizon', label: 'Horizon (min)', value: (row) => row.horizon, numeric: true, digits: 0 },
            { key: 'model', label: 'Selected specification', value: (row) => row.selected_model, rowHeader: true },
            { key: 'n', label: 'Features', value: (row) => row.n_features, numeric: true, digits: 0 },
            { key: 'rmse', label: 'Validation RMSE', value: (row) => row.validation_RMSE, numeric: true },
            { key: 'features', label: 'Kept', value: (row) => row.features.map(featureLabel).join('; '), wrap: true, sortable: false },
          ]}
          rowKey={(row) => String(row.horizon)}
          exportName="cloudcast-selected-features.csv"
        />
        <div className={styles.figure}>
          <div className={styles.controls}>
            <div className={styles.field}>
              <span>Method</span>
              <SegmentedControl
                label="Selection method"
                value={method}
                options={[
                  { value: 'correlation', label: 'Correlation screen' },
                  { value: 'vif', label: 'VIF elimination' },
                  { value: 'backward', label: 'Backward elimination' },
                  { value: 'pca', label: 'PCA loadings' },
                ]}
                onChange={(value) => setMethod(value as Method)}
              />
            </div>
            {method !== 'pca' ? (
              <div className={styles.field}>
                <span>Horizon</span>
                <SegmentedControl
                  label="Forecast horizon"
                  value={String(horizon)}
                  options={HORIZONS.map((value) => ({ value: String(value), label: `${value} min` }))}
                  onChange={(value) => setHorizon(Number(value))}
                />
              </div>
            ) : null}
          </div>
          <p className={styles.caption}>{METHOD_NOTES[method]}</p>
          <MethodDetail data={data} method={method} horizon={horizon} />
        </div>
      </Section>

      <Section title="How did each specification score?" finding="Validation RMSE for every regression specification and two reference forecasts, on the same target-aligned design.">
        <div className={styles.field}>
          <span>Horizon</span>
          <SegmentedControl
            label="Scoring horizon"
            value={String(horizon)}
            options={HORIZONS.map((value) => ({ value: String(value), label: `${value} min` }))}
            onChange={(value) => setHorizon(Number(value))}
          />
        </div>
        <DataTable
          label="Feature-selection validation scores"
          rows={data.validation.filter((row) => row.horizon === horizon)}
          columns={[
            { key: 'model', label: 'Specification', value: (row) => row.model, rowHeader: true },
            { key: 'features', label: 'Features', value: (row) => row.n_features, numeric: true, digits: 0 },
            { key: 'fit', label: 'Fitting rows', value: (row) => row.n_fit, numeric: true, digits: 0 },
            { key: 'n', label: 'Scored minutes', value: (row) => row.n_validation, numeric: true, digits: 0 },
            { key: 'rmse', label: 'RMSE', value: (row) => row.RMSE, numeric: true },
            { key: 'mae', label: 'MAE', value: (row) => row.MAE, numeric: true },
            { key: 'smape', label: 'sMAPE (%)', value: (row) => row.sMAPE, numeric: true, digits: 3 },
          ]}
          rowKey={(row) => row.model}
          initialSort={{ key: 'rmse', direction: 'ascending' }}
          exportName={`cloudcast-feature-validation-h${horizon}.csv`}
        />
        <p className={styles.note}>
          These scores come from the feature-selection run. The strict origin-aligned regression results that sit beside the forecasting models are on the Model Performance page and are not interchangeable with these.
        </p>
      </Section>

      <DisclosureGroup>
        <Disclosure title="Variance inflation and the cautions recorded with this analysis">
          <div className={styles.equations}>
            <p>The variance inflation factor for predictor <InlineMath tex="j" /> uses the <InlineMath tex="R_j^2" /> from regressing that predictor on the others. A value of 10 means its coefficient variance is ten times what it would be without overlap.</p>
            <BlockMath tex={VIF} />
            <p>Design: {data.design}.</p>
            <div className={styles.prose}>
              <ul>
                {data.cautions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </Disclosure>
      </DisclosureGroup>
    </Sections>
  )
}

function SingularValues({ data }: { data: FeaturesResponse }) {
  const palette = useChartTheme()
  const traces = useMemo(
    () => [
      {
        type: 'bar',
        x: data.singular_values.map((row) => row.index),
        y: data.singular_values.map((row) => row.singular_value),
        marker: { color: data.singular_values.map((row) => (row.index <= data.raw_standardized_rank ? palette.series[0] : palette.series[2])) },
        hovertemplate: 'Singular value %{x}<br>%{y:.3e}<extra></extra>',
      },
    ],
    [data, palette],
  )
  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      showlegend: false,
      margin: { l: 64, r: 12, t: 12, b: 48 },
      xaxis: { ...base.xaxis, title: { text: 'Singular value index', font: base.font }, dtick: 1 },
      yaxis: { ...base.yaxis, type: 'log', title: { text: 'Singular value (log scale)', font: base.font }, exponentformat: 'power' },
    }
  }, [palette])
  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Singular values of the standardized raw columns</h3>
      <InteractiveChart
        data={traces}
        layout={layout}
        viewKey={palette.canvas}
        height={300}
        emptyLabel="No singular values were saved."
        exportCsv={{
          fileName: 'cloudcast-singular-values.csv',
          headers: ['index', 'singular_value'],
          rows: () => data.singular_values.map((row) => [row.index, row.singular_value]),
          available: true,
        }}
      />
      <p className={styles.caption}>
        The last {data.raw_input_column_count - data.raw_standardized_rank} values are at floating-point zero (about 10⁻¹⁴), one for each exact identity.
      </p>
    </div>
  )
}

function PcaFigure({ data }: { data: FeaturesResponse }) {
  const palette = useChartTheme()
  const traces = useMemo(
    () => [
      {
        type: 'bar',
        name: 'Explained by component',
        x: data.pca_variance.map((row) => row.component),
        y: data.pca_variance.map((row) => row.explained_variance_ratio * 100),
        marker: { color: palette.series[0] },
        hovertemplate: 'Component %{x}<br>%{y:.2f}% of variance<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Cumulative',
        x: data.pca_variance.map((row) => row.component),
        y: data.pca_variance.map((row) => row.cumulative_variance * 100),
        line: { color: palette.series[1], width: 1.6 },
        marker: { color: palette.series[1], size: 6 },
        hovertemplate: 'First %{x} components<br>%{y:.2f}% cumulative<extra></extra>',
      },
    ],
    [data, palette],
  )
  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      showlegend: false,
      margin: { l: 64, r: 12, t: 12, b: 48 },
      shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 95, y1: 95, line: { color: palette.series[3], width: 1, dash: 'dash' } }],
      annotations: [{ xref: 'paper', x: 1, y: 95, xanchor: 'right', yanchor: 'bottom', text: '95%', showarrow: false, font: { ...base.font, size: 11 } }],
      xaxis: { ...base.xaxis, title: { text: 'Principal component', font: base.font }, dtick: 1 },
      yaxis: { ...base.yaxis, title: { text: 'Variance explained (%)', font: base.font }, range: [0, 102] },
    }
  }, [palette])
  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>Explained variance of the one-minute candidate predictors</h3>
      <ul className={styles.legend}>
        <li>
          <i className={styles.lineKey} style={{ background: palette.series[0], height: 10, width: 12 }} aria-hidden="true" />
          Single component
        </li>
        <li>
          <i className={styles.lineKey} style={{ background: palette.series[1] }} aria-hidden="true" />
          Cumulative
        </li>
        <li>
          <i className={styles.dashKey} style={{ color: palette.series[3] }} aria-hidden="true" />
          95% threshold used to choose the number of components
        </li>
      </ul>
      <InteractiveChart
        data={traces}
        layout={layout}
        viewKey={palette.canvas}
        height={320}
        emptyLabel="No principal components were saved."
        exportCsv={{
          fileName: 'cloudcast-pca-explained-variance.csv',
          headers: ['component', 'explained_variance_ratio', 'cumulative_variance'],
          rows: () => data.pca_variance.map((row) => [row.component, row.explained_variance_ratio, row.cumulative_variance]),
          available: true,
        }}
      />
    </div>
  )
}

function MethodDetail({ data, method, horizon }: { data: FeaturesResponse; method: Method; horizon: number }) {
  if (method === 'correlation') {
    const rows = data.correlations.filter((row) => row.horizon === horizon)
    const columns: Array<Column<(typeof rows)[number]>> = [
      { key: 'feature', label: 'Predictor', value: (row) => featureLabel(row.feature), render: (row) => <Feature name={row.feature} />, rowHeader: true },
      { key: 'correlation', label: 'Correlation with target', value: (row) => row.correlation, numeric: true, digits: 4 },
      { key: 'absolute', label: 'Magnitude', value: (row) => Math.abs(row.correlation), numeric: true, digits: 4 },
    ]
    return <DataTable label="Correlation screening" rows={rows} columns={columns} rowKey={(row) => row.feature} initialSort={{ key: 'absolute', direction: 'descending' }} />
  }
  if (method === 'vif') {
    const steps = data.vif_elimination.filter((row) => row.horizon === horizon)
    const final = data.vif_final.filter((row) => row.horizon === horizon)
    return (
      <div className={styles.pair}>
        <DataTable
          label="VIF elimination steps"
          caption="Removed in order"
          rows={steps}
          columns={[
            { key: 'step', label: 'Step', value: (row) => row.step, numeric: true, digits: 0 },
            { key: 'removed', label: 'Removed', value: (row) => featureLabel(row.removed), render: (row) => <Feature name={row.removed} />, rowHeader: true },
            { key: 'vif', label: 'VIF when removed', value: (row) => row.VIF_before_removal, numeric: true },
            { key: 'remaining', label: 'Left', value: (row) => row.remaining_features, numeric: true, digits: 0 },
          ]}
          rowKey={(row) => `${row.step}`}
        />
        <DataTable
          label="Remaining predictors after VIF elimination"
          caption={`Remaining, all below ${fmt(data.vif_limit, 0)}`}
          rows={final}
          columns={[
            { key: 'feature', label: 'Predictor', value: (row) => featureLabel(row.feature), render: (row) => <Feature name={row.feature} />, rowHeader: true },
            { key: 'vif', label: 'VIF', value: (row) => row.VIF, numeric: true },
          ]}
          rowKey={(row) => row.feature}
          initialSort={{ key: 'vif', direction: 'descending' }}
        />
      </div>
    )
  }
  if (method === 'backward') {
    const steps = data.backward_elimination.filter((row) => row.horizon === horizon)
    if (steps.length === 0) {
      return <p className={styles.note}>No predictor was removed at the {horizon}-minute horizon: every term was significant at the 5% level, so all twelve were kept.</p>
    }
    return (
      <DataTable
        label="Backward elimination steps"
        rows={steps}
        columns={[
          { key: 'step', label: 'Step', value: (row) => row.step, numeric: true, digits: 0 },
          { key: 'removed', label: 'Removed', value: (row) => featureLabel(row.removed), render: (row) => <Feature name={row.removed} />, rowHeader: true },
          { key: 'p', label: 'p-value when removed', value: (row) => row.p_value, numeric: true, digits: 4 },
          { key: 'remaining', label: 'Left', value: (row) => row.remaining_features, numeric: true, digits: 0 },
        ]}
        rowKey={(row) => `${row.step}`}
      />
    )
  }
  const loadings = data.pca_loadings
  const shown = loadings.components.slice(0, 5)
  const rows = loadings.features.map((feature, index) => ({ feature, values: loadings.values[index] }))
  return (
    <DataTable
      label="PCA loadings"
      caption={`Loadings on the first ${shown.length} of ${formatCount(loadings.components.length)} components`}
      rows={rows}
      columns={[
        { key: 'feature', label: 'Predictor', value: (row) => featureLabel(row.feature), render: (row) => <Feature name={row.feature} />, rowHeader: true },
        ...shown.map((component, index) => ({
          key: component,
          label: component.replace('_', ''),
          value: (row: (typeof rows)[number]) => row.values[index],
          numeric: true,
          digits: 3,
        })),
      ]}
      rowKey={(row) => row.feature}
    />
  )
}
