import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { axisRef, bandShapes, correlationBars, lagLayout, minuteAxis, minuteIso, stackedLayout } from '../../components/research/charts.ts'
import { DataTable } from '../../components/research/DataTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtP, fmtSig, phraseP, scaleLabel } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useResidualSeries, useResiduals } from '../../services/queries.ts'
import type { ResidualBlock, ResidualSeriesResponse, ResidualsResponse, TableRecord } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { flag, modelKey, num, sentenceCase, text } from './diagnostics.ts'

const SERIES_LABELS: Record<string, string> = {
  training_innovations: 'Training innovations',
  validation_operational_one_step: 'Validation one-step errors',
  training_one_step_fitted: 'Training one-step fitted errors',
  validation_operational: 'Validation forecast errors',
  training_conditional_one_step: 'Training conditional one-step errors',
  validation_conditional_one_step: 'Validation conditional one-step errors',
}

const seriesLabel = (value: string) => SERIES_LABELS[value] ?? sentenceCase(value)

export function ResidualsTab() {
  const query = useResiduals()
  return (
    <QueryView query={query} label="Loading residual diagnostics" title="Residual diagnostics are unavailable">
      {(data) => <Residuals data={data} />}
    </QueryView>
  )
}

function Residuals({ data }: { data: ResidualsResponse }) {
  const selectedModel = data.models.find((row) => row.selected) ?? data.models[0]
  const [choice, setChoice] = useState(modelKey(selectedModel.scale, selectedModel.model))
  const current = data.models.find((row) => modelKey(row.scale, row.model) === choice) ?? selectedModel
  const forModel = (rows: TableRecord[]) => rows.filter((row) => text(row, 'model') === current.model && text(row, 'scale') === current.scale && text(row, 'variant') === 'original')

  const whiteness = forModel(data.whiteness)
  const selectedWhiteness = data.whiteness.filter((row) => text(row, 'model') === selectedModel.model && text(row, 'scale') === selectedModel.scale && text(row, 'variant') === 'original')
  const rejected = selectedWhiteness.filter((row) => (num(row, 'LB_p') ?? 1) < data.threshold)
  const validationRows = selectedWhiteness.filter((row) => text(row, 'series').startsWith('validation'))
  const bias = forModel(data.error_variance_bias)
  const ratios = forModel(data.variance_ratios)
  const poles = forModel(data.pole_zero)
  const label = `${current.model} · ${scaleLabel(current.scale)}`

  return (
    <Sections>
      <Section
        title="Are the selected model's errors white noise?"
        finding={
          <>
            {rejected.length === selectedWhiteness.length && selectedWhiteness.length > 0 ? 'No. ' : rejected.length ? 'Not entirely. ' : 'Yes. '}
            The Ljung–Box test rejects white noise for {rejected.length} of {selectedWhiteness.length} checks on {selectedModel.model}
            {validationRows.length
              ? `, including the Day 4 one-step errors (${validationRows.map((row) => `lag ${num(row, 'lag')}: ${phraseP(num(row, 'LB_p'))}`).join(', ')})`
              : ''}
            . Some autocorrelation is left unexplained: the errors are not independent, so prediction intervals that assume white-noise errors would be too narrow.
          </>
        }
      >
        <div className={styles.controls}>
          <Select
            label="Model"
            id="residual-model"
            value={choice}
            options={data.models.map((row) => ({ value: modelKey(row.scale, row.model), label: `${row.model} · ${scaleLabel(row.scale)}${row.selected ? ' (selected)' : ''}` }))}
            onChange={(event) => setChoice(event.target.value)}
          />
        </div>
        <ResidualFigures scale={current.scale} model={current.model} />
        <DataTable
          label={`Whiteness tests for ${label}`}
          caption={`${label}. Q is the Box–Pierce statistic and LB the Ljung–Box statistic; p-values below ${data.threshold} reject white noise.`}
          rows={whiteness}
          columns={[
            { key: 'series', label: 'Series', value: (row) => seriesLabel(text(row, 'series')), rowHeader: true },
            { key: 'lag', label: 'Lags', value: (row) => num(row, 'lag'), numeric: true, digits: 0 },
            { key: 'n', label: 'n', value: (row) => num(row, 'n'), numeric: true, render: (row) => formatCount(num(row, 'n') ?? 0) },
            { key: 'df', label: 'df', value: (row) => num(row, 'df'), numeric: true, digits: 0 },
            { key: 'q', label: 'Q', value: (row) => num(row, 'Q'), numeric: true },
            { key: 'q_p', label: 'Q p', value: (row) => num(row, 'Q_p'), numeric: true, render: (row) => fmtP(num(row, 'Q_p')) },
            { key: 'lb', label: 'LB', value: (row) => num(row, 'Ljung_Box'), numeric: true },
            {
              key: 'lb_p',
              label: 'LB p',
              value: (row) => num(row, 'LB_p'),
              numeric: true,
              render: (row) => <span className={(num(row, 'LB_p') ?? 1) < data.threshold ? styles.negative : undefined}>{fmtP(num(row, 'LB_p'))}</span>,
            },
          ]}
          rowKey={(row) => `${text(row, 'series')}|${num(row, 'lag')}`}
          exportName="cloudcast-whiteness.csv"
        />
        <p className={styles.note}>
          Training innovations are conditional one-step residuals from the fitting window. Validation errors are Day 4 one-step forecast errors (actual minus prediction) from the strict design. Neither is the error of the published multi-step forecast.
        </p>
      </Section>

      <Section
        title="Are the errors biased, and how fast does their variance grow?"
        finding={<BiasFinding bias={bias} ratios={ratios} />}
      >
        <DataTable
          label={`Error mean and variance for ${label}`}
          caption={`${label}. The mean-error test uses a HAC standard error with the listed lag window; the interval is for the mean error, not for individual forecasts.`}
          rows={bias}
          columns={[
            { key: 'series', label: 'Series', value: (row) => seriesLabel(text(row, 'series')), rowHeader: true },
            { key: 'h', label: 'Horizon', value: (row) => num(row, 'horizon'), numeric: true, render: (row) => `${num(row, 'horizon')} min` },
            { key: 'n', label: 'n', value: (row) => num(row, 'n'), numeric: true, render: (row) => formatCount(num(row, 'n') ?? 0) },
            { key: 'mean', label: 'Mean error', value: (row) => num(row, 'mean'), numeric: true },
            { key: 'low', label: 'CI low', value: (row) => num(row, 'mean_CI_low'), numeric: true },
            { key: 'high', label: 'CI high', value: (row) => num(row, 'mean_CI_high'), numeric: true },
            { key: 'p', label: 'HAC p', value: (row) => num(row, 'HAC_mean_p'), numeric: true, render: (row) => fmtP(num(row, 'HAC_mean_p')) },
            { key: 'var', label: 'Variance', value: (row) => num(row, 'variance'), numeric: true, render: (row) => fmtSig(num(row, 'variance'), 5) },
            { key: 'rmse', label: 'RMSE', value: (row) => num(row, 'RMSE'), numeric: true },
            { key: 'unit', label: 'Unit', value: (row) => text(row, 'unit') },
          ]}
          rowKey={(row) => `${text(row, 'series')}|${num(row, 'horizon')}`}
        />
        <DataTable
          label={`Variance ratios for ${label}`}
          caption="Validation error variance divided by training one-step variance. Only the one-minute ratio compares like with like; longer horizons are descriptive."
          rows={ratios}
          columns={[
            { key: 'h', label: 'Horizon', value: (row) => num(row, 'horizon'), rowHeader: true, render: (row) => `${num(row, 'horizon')} min` },
            { key: 'matched', label: 'Matched horizon', value: (row) => flag(row, 'matched_horizon') },
            { key: 'train', label: 'Training variance', value: (row) => num(row, 'training_one_step_variance'), numeric: true, render: (row) => fmtSig(num(row, 'training_one_step_variance'), 5) },
            { key: 'val', label: 'Validation variance', value: (row) => num(row, 'validation_variance'), numeric: true, render: (row) => fmtSig(num(row, 'validation_variance'), 5) },
            { key: 'ratio', label: 'Ratio', value: (row) => num(row, 'ratio'), numeric: true, digits: 3 },
          ]}
          rowKey={(row) => String(num(row, 'horizon'))}
        />
      </Section>

      <Section
        title="Could the model be simplified?"
        finding={`No simplification was adopted: ${data.cancellations_accepted ?? 0} of ${data.simplification.length} cancellation and pruning trials were accepted. A pole and zero cancel only when they nearly coincide; the selected model's moving-average zero sits well away from the unit-root pole that its first difference creates.`}
      >
        <DataTable
          label={`Poles and zeros for ${label}`}
          caption={`${label}. Roots are reported as reciprocal roots; distance is between the nearest pole and zero.`}
          rows={poles}
          columns={[
            { key: 'factor', label: 'Factor', value: (row) => sentenceCase(text(row, 'factor')), rowHeader: true, wrap: true },
            { key: 'poles', label: 'Poles', value: (row) => num(row, 'pole_count'), numeric: true, digits: 0 },
            { key: 'zeros', label: 'Zeros', value: (row) => num(row, 'zero_count'), numeric: true, digits: 0 },
            { key: 'pole', label: 'Pole (real)', value: (row) => num(row, 'pole_real'), numeric: true, digits: 4 },
            { key: 'zero', label: 'Zero (real)', value: (row) => num(row, 'zero_real'), numeric: true, digits: 4 },
            { key: 'distance', label: 'Distance', value: (row) => num(row, 'distance'), numeric: true, digits: 4 },
            { key: 'near', label: 'Near pair', value: (row) => flag(row, 'near_pair') },
          ]}
          rowKey={(row, index) => `${text(row, 'factor')}|${index}`}
        />
        <DataTable
          label="Simplification trials"
          caption="Each trial constrains the parent model and refits on common dates. RMSE is strict 15-minute validation; ΔBIC is trial minus parent on the conditional fit."
          rows={data.simplification}
          columns={[
            { key: 'model', label: 'Parent', value: (row) => `${text(row, 'model')} · ${scaleLabel(text(row, 'scale'))}`, rowHeader: true },
            { key: 'trial', label: 'Trial', value: (row) => text(row, 'trial') },
            { key: 'variant', label: 'Kind', value: (row) => sentenceCase(text(row, 'trial_variant')) },
            { key: 'dbic', label: 'ΔBIC', value: (row) => num(row, 'delta_BIC'), numeric: true },
            { key: 'parent', label: 'Parent RMSE', value: (row) => num(row, 'parent_RMSE15'), numeric: true },
            { key: 'trialRmse', label: 'Trial RMSE', value: (row) => num(row, 'trial_RMSE15'), numeric: true },
            { key: 'accepted', label: 'Accepted', value: (row) => flag(row, 'accept_cancellation') },
            { key: 'reason', label: 'What was tried', value: (row) => text(row, 'reason'), wrap: true, sortable: false },
          ]}
          rowKey={(row, index) => `${text(row, 'model')}|${text(row, 'trial')}|${index}`}
        />
      </Section>

      <InnovationStatistics data={data} />

      <DisclosureGroup>
        <Disclosure title="Notes recorded with the residual diagnostics">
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

function BiasFinding({ bias, ratios }: { bias: TableRecord[]; ratios: TableRecord[] }) {
  const pValues = bias.map((row) => num(row, 'HAC_mean_p')).filter((value): value is number => value !== null)
  const oneMinute = ratios.find((row) => num(row, 'horizon') === 1)
  const longest = ratios.reduce<TableRecord | undefined>((best, row) => (!best || (num(row, 'horizon') ?? 0) > (num(best, 'horizon') ?? 0) ? row : best), undefined)
  return (
    <>
      {pValues.length && Math.min(...pValues) >= 0.05
        ? `No detectable bias: the mean error is not significantly different from zero for any series or horizon (smallest HAC p = ${fmt(Math.min(...pValues), 3)}). `
        : pValues.length
          ? `The mean error differs from zero for at least one series (smallest HAC p = ${fmtP(Math.min(...pValues))}). `
          : ''}
      {oneMinute ? `Day 4 one-minute error variance is ${fmt(num(oneMinute, 'ratio'), 2)} times the training variance` : ''}
      {longest && longest !== oneMinute ? `, rising to ${fmt(num(longest, 'ratio'), 2)} times at ${num(longest, 'horizon')} minutes as multi-step errors accumulate.` : '.'}
    </>
  )
}

function InnovationStatistics({ data }: { data: ResidualsResponse }) {
  const scales = [...new Set(data.innovation_statistics.map((row) => text(row, 'scale')))]
  const [scale, setScale] = useState(scales[0] ?? 'raw')
  const rows = data.innovation_statistics.filter((row) => text(row, 'scale') === scale)
  return (
    <Section
      title="How large are the training innovations?"
      finding="Sums of squares and BIC are shown one scale at a time. They are comparable only between models on the same scale fitted to the same number of observations; seasonal terms shorten the usable window, so the counts differ."
    >
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Scale</span>
          <SegmentedControl label="Innovation scale" value={scale} options={scales.map((value) => ({ value, label: scaleLabel(value) }))} onChange={setScale} />
        </div>
      </div>
      <DataTable
        label={`Training innovation statistics, ${scaleLabel(scale)} scale`}
        rows={rows}
        columns={[
          { key: 'model', label: 'Model', value: (row) => text(row, 'model'), rowHeader: true },
          { key: 'variant', label: 'Variant', value: (row) => sentenceCase(text(row, 'variant')) },
          { key: 'n', label: 'n', value: (row) => num(row, 'n'), numeric: true, render: (row) => formatCount(num(row, 'n') ?? 0) },
          { key: 'start', label: 'First minute', value: (row) => text(row, 'first_minute'), render: (row) => formatUtc(text(row, 'first_minute').replace(' ', 'T').replace('+00:00', 'Z'), true) },
          { key: 'mean', label: 'Mean', value: (row) => num(row, 'mean'), numeric: true, render: (row) => fmtSig(num(row, 'mean'), 4) },
          { key: 'sse', label: 'SSE', value: (row) => num(row, 'SSE'), numeric: true, render: (row) => fmtSig(num(row, 'SSE'), 6) },
          { key: 'var', label: 'Innovation variance', value: (row) => num(row, 'estimated_error_variance'), numeric: true, render: (row) => fmtSig(num(row, 'estimated_error_variance'), 5) },
          { key: 'bic', label: 'Conditional BIC', value: (row) => num(row, 'conditional_BIC'), numeric: true },
          { key: 'unit', label: 'Unit', value: (row) => text(row, 'unit') },
        ]}
        rowKey={(row) => `${text(row, 'model')}|${text(row, 'variant')}`}
        initialSort={{ key: 'n', direction: 'descending' }}
      />
    </Section>
  )
}

function ResidualFigures({ scale, model }: { scale: string; model: string }) {
  const query = useResidualSeries(scale, model)
  if (query.isError) return <SeriesError onRetry={() => void query.refetch()} />
  if (!query.data) return <p className={styles.note}>Loading the residual series.</p>
  return <ResidualCharts body={query.data} loading={query.isPlaceholderData} />
}

function ResidualCharts({ body, loading }: { body: ResidualSeriesResponse; loading: boolean }) {
  const palette = useChartTheme()
  const blocks = useMemo(() => [body.training, body.validation], [body])

  const traces = useMemo(
    () =>
      blocks.map((block, index) => {
        const axis = block.start ? minuteAxis(block.start, block.values.length, block.step_seconds) : { times: [], labels: [] }
        return {
          type: 'scatter',
          mode: 'lines',
          name: block.label,
          x: axis.times,
          y: block.values,
          yaxis: axisRef(index),
          customdata: axis.labels,
          line: { color: palette.series[index], width: 1 },
          hovertemplate: `%{customdata}<br>${block.label} %{y:,.6~g}<extra></extra>`,
        }
      }),
    [blocks, palette],
  )

  const layout = useMemo(() => {
    const base = stackedLayout(palette, blocks.map((block) => block.unit), { gap: 0.1 })
    return {
      ...base,
      shapes: blocks.map((_, index) => ({ type: 'line', xref: 'paper', x0: 0, x1: 1, yref: axisRef(index), y0: 0, y1: 0, line: { color: palette.muted, width: 1 } })),
    }
  }, [blocks, palette])

  return (
    <>
      <div className={styles.figure}>
        <h3 className={styles.figureTitle}>Residuals over time</h3>
        <InteractiveChart
          data={traces}
          layout={layout}
          viewKey={`${body.scale}|${body.model}|${palette.canvas}`}
          height={420}
          emptyLabel="No residuals were saved for this model."
          exportCsv={{
            fileName: `cloudcast-residuals-${body.scale}.csv`,
            headers: ['series', 'minute_utc', 'value'],
            rows: () => blocks.flatMap((block) => (block.start ? block.values.map((value, index) => [block.label, minuteIso(block.start as string, index, block.step_seconds), value]) : [])),
            available: !loading,
          }}
        />
        <p className={styles.caption}>
          Top: {body.training.label.toLowerCase()} ({formatCount(body.training.n)} minutes, mean {fmtSig(body.training.mean, 4)}). Bottom: {body.validation.label.toLowerCase()} ({formatCount(body.validation.n)} minutes, mean {fmtSig(body.validation.mean, 4)}). Each panel keeps its own unit.
        </p>
      </div>
      <div className={styles.pair}>
        {blocks.map((block, index) => (
          <AcfFigure key={block.label} block={block} lags={body.acf_lags} color={palette.series[index]} id={`${body.scale}-${index}`} convention={body.acf_convention} />
        ))}
      </div>
    </>
  )
}

function AcfFigure({ block, lags, color, id, convention }: { block: ResidualBlock; lags: number; color: string; id: string; convention: string }) {
  const palette = useChartTheme()
  const x = useMemo(() => Array.from({ length: block.acf.length }, (_, index) => index + 1), [block.acf.length])
  const layout = useMemo(() => lagLayout(palette, 'Lag (minutes)', 'ACF', bandShapes(block.bound, palette)), [block.bound, palette])
  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>ACF of {block.label.toLowerCase()}</h3>
      <InteractiveChart
        data={[correlationBars(x, block.acf, color, 'ACF', 'ACF')]}
        layout={layout}
        viewKey={`${id}|${block.n}|${palette.canvas}`}
        height={280}
        emptyLabel="No autocorrelations were computed."
        exportCsv={{
          fileName: `cloudcast-residual-acf-${id}.csv`,
          headers: ['lag', 'acf'],
          rows: () => block.acf.map((value, index) => [index + 1, value]),
          available: true,
        }}
      />
      <p className={styles.caption}>
        Lags 1–{lags}, n = {formatCount(block.n)}, band ±{fmt(block.bound, 4)}. {convention.split(',')[0]}.
      </p>
    </div>
  )
}
