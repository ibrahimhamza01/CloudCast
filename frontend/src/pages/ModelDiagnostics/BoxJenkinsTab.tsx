import { useMemo, useState, type ReactNode } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { bandShapes, correlationBars, lagLayout } from '../../components/research/charts.ts'
import { DataTable } from '../../components/research/DataTable.tsx'
import { GpacTable } from '../../components/research/GpacTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt, fmtP, phraseP, scaleLabel } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useBjInnovations, useBoxJenkins, useComparison } from '../../services/queries.ts'
import type { BjInnovationsResponse, BoxJenkinsResponse, Series } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { flag, num, sentenceCase, text } from './diagnostics.ts'

const GENERAL = String.raw`y_t=\frac{B(q)}{F(q)}\,u_t+\frac{C(q)}{D(q)}\,\varepsilon_t`
const RETAINED = String.raw`y_t=b_0\,u_t+\frac{1+c_1q^{-1}}{1+d_1q^{-1}+d_2q^{-2}+d_3q^{-3}+d_4q^{-4}+d_5q^{-5}}\,\varepsilon_t`
const INNOVATION = String.raw`\varepsilon_t=\frac{D(q)}{C(q)}\left(y_t-\frac{B(q)}{F(q)}\,u_t\right)`

export function BoxJenkinsTab() {
  const query = useBoxJenkins()
  return (
    <QueryView query={query} label="Loading the Box–Jenkins model" title="Box–Jenkins results are unavailable">
      {(data) => <BoxJenkins data={data} />}
    </QueryView>
  )
}

function BoxJenkins({ data }: { data: BoxJenkinsResponse }) {
  const scales = Object.keys(data.scales)
  const [scale, setScale] = useState(data.retained_scale)
  const info = data.scales[scale]
  const model = info?.training_representative ?? data.retained_model
  const impulse = data.impulse_response[scale]
  const lagZero = impulse?.values[0] ?? null
  const laterPeak = impulse ? Math.max(...impulse.values.slice(1).map((value) => Math.abs(value ?? 0))) : null

  const parameters = data.parameters.filter((row) => text(row, 'model') === model && text(row, 'scale') === scale)
  const inputChecks = data.input_whiteness.filter((row) => text(row, 'scale') === scale)
  const validationInput = inputChecks.filter((row) => text(row, 'split') === 'validation')
  const residualTests = data.residual_tests.filter((row) => text(row, 'model') === model && text(row, 'scale') === scale)
  const prewhitening = data.prewhitening.filter((row) => text(row, 'scale') === scale)
  const chosenFilter = prewhitening.find((row) => flag(row, 'selected'))

  return (
    <Sections>
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Scale</span>
          <SegmentedControl
            label="Box–Jenkins scale"
            value={scale}
            options={scales.map((value) => ({ value, label: `${scaleLabel(value)}${value === data.retained_scale ? ' (retained)' : ''}` }))}
            onChange={setScale}
          />
        </div>
      </div>

      <Section
        title="Can conversation counts help forecast token demand?"
        finding={
          <>
            The Box–Jenkins model adds the number of conversation requests per minute as an input. On the {scaleLabel(scale).toLowerCase()} scale the training fit chose {model}: the effect of the input is almost entirely immediate (impulse weight {fmt(lagZero, 3)} at lag 0, at most {fmt(laterPeak, 3)} at any later lag), and the remaining noise follows a short ARMA pattern.
            {' '}An immediate effect helps only when the input is known; when forecasting, the request count must itself be forecast first.
          </>
        }
      >
        <div className={styles.equations}>
          <BlockMath tex={GENERAL} />
          <p>
            Here <InlineMath tex="y_t" /> is the standardized first difference of generated-token demand, and <InlineMath tex="u_t" /> is the standardized first difference of {data.input.replaceAll('_', ' ')}. <InlineMath tex="q^{-1}" /> is the one-minute backshift, <InlineMath tex="B/F" /> is the transfer function, and <InlineMath tex="C/D" /> is the noise model. The retained form has no input dynamics and a fifth-order noise denominator.
          </p>
          <BlockMath tex={RETAINED} />
        </div>
        <DataTable
          label={`${model} estimates, ${scaleLabel(scale)} scale`}
          caption={`${model}, ${scaleLabel(scale)} scale, fitted on the first ${formatCount(data.fit_rows)} minutes by nonlinear least squares. Coefficients are in standardized units.`}
          rows={parameters}
          columns={[
            { key: 'parameter', label: 'Parameter', value: (row) => text(row, 'parameter'), rowHeader: true },
            { key: 'estimate', label: 'Estimate', value: (row) => num(row, 'estimate'), numeric: true, digits: 4 },
            { key: 'se', label: 'Std. error', value: (row) => num(row, 'std_error'), numeric: true, digits: 4 },
            { key: 'low', label: '95% CI low', value: (row) => num(row, 'CI_low'), numeric: true, digits: 4 },
            { key: 'high', label: '95% CI high', value: (row) => num(row, 'CI_high'), numeric: true, digits: 4 },
            { key: 'reliable', label: 'Interval reliable', value: (row) => flag(row, 'CI_reliable_local') },
          ]}
          rowKey={(row) => text(row, 'parameter')}
        />
      </Section>

      <Section
        title="Was the input prewhitened adequately?"
        finding={
          <>
            Within the fitting window, yes: {chosenFilter ? `a ${text(chosenFilter, 'input_model').toLowerCase()} filter with lags up to ${num(chosenFilter, 'max_AR_lag')} ` : 'the selected filter '}
            leaves input residuals that pass the whiteness checks. On Day 4 it does not hold up
            {validationInput.length ? ` (${validationInput.map((row) => `lag ${num(row, 'lag')}: ${phraseP(num(row, 'p'))}`).join(', ')})` : ''}, so the input's own dynamics shifted out of sample.
          </>
        }
      >
        <DataTable
          label={`Input whiteness after prewhitening, ${scaleLabel(scale)} scale`}
          caption="Box–Pierce Q on the prewhitened input. At lag 20 the filter uses all available degrees of freedom, so no p-value exists."
          rows={inputChecks}
          columns={[
            { key: 'split', label: 'Window', value: (row) => (text(row, 'split') === 'fit' ? 'Fit (Days 1–3)' : 'Validation (Day 4)'), rowHeader: true },
            { key: 'lag', label: 'Lags', value: (row) => num(row, 'lag'), numeric: true, digits: 0 },
            { key: 'n', label: 'n', value: (row) => num(row, 'n'), numeric: true, render: (row) => formatCount(num(row, 'n') ?? 0) },
            { key: 'df', label: 'df', value: (row) => num(row, 'df'), numeric: true, digits: 0 },
            { key: 'q', label: 'Q', value: (row) => num(row, 'Q'), numeric: true },
            { key: 'p', label: 'p', value: (row) => num(row, 'p'), numeric: true, render: (row) => fmtP(num(row, 'p')) },
          ]}
          rowKey={(row) => `${text(row, 'split')}|${num(row, 'lag')}`}
        />
        <DataTable
          label="Stationarity of the differenced input and output"
          caption="ADF and KPSS on the standardized first differences. A KPSS p-value of 0.10 is the top of the lookup table, so the true value is at least that."
          rows={data.stationarity.filter((row) => text(row, 'scale') === scale)}
          columns={[
            { key: 'series', label: 'Series', value: (row) => sentenceCase(text(row, 'series')), rowHeader: true },
            { key: 'n', label: 'n', value: (row) => num(row, 'n'), numeric: true, render: (row) => formatCount(num(row, 'n') ?? 0) },
            { key: 'adf', label: 'ADF p', value: (row) => num(row, 'ADF_p'), numeric: true, render: (row) => fmtP(num(row, 'ADF_p')) },
            {
              key: 'kpss',
              label: 'KPSS p',
              value: (row) => num(row, 'KPSS_p'),
              numeric: true,
              render: (row) => fmtP(num(row, 'KPSS_p'), num(row, 'KPSS_p') === 0.1 ? 'at_least' : num(row, 'KPSS_p') === 0.01 ? 'at_most' : 'interpolated'),
            },
          ]}
          rowKey={(row) => text(row, 'series')}
        />
        {chosenFilter ? (
          <p className={styles.note}>
            Prewhitening filter: {text(chosenFilter, 'input_model')}, autoregressive lags {text(chosenFilter, 'AR_lags')}, chosen by BIC on the fitting window among {prewhitening.length} candidates.
          </p>
        ) : null}
      </Section>

      <Section
        title="How does the output respond to the input?"
        finding={`The cross-correlation and estimated impulse response use both series after prewhitening. Positive lags mean the input leads. The band uses ${formatCount(data.ccf_n)} observations.`}
      >
        <div className={styles.pair}>
          <LagFigure
            title="Prewhitened cross-correlation"
            lags={data.ccf[scale]?.lags ?? []}
            values={data.ccf[scale]?.values ?? []}
            bound={data.ccf_bound}
            yTitle="CCF"
            fileName={`cloudcast-bj-ccf-${scale}.csv`}
            caption={<>Correlation between the prewhitened output and input at lags −60 to 60. The dashed lines mark <InlineMath tex={String.raw`\pm 1.96/\sqrt{n}`} />.</>}
          />
          <LagFigure
            title="Estimated impulse response"
            lags={impulse?.lags ?? []}
            values={impulse?.values ?? []}
            bound={null}
            yTitle="Weight"
            fileName={`cloudcast-bj-impulse-${scale}.csv`}
            caption="Weights from regressing the prewhitened output on the current and past prewhitened input. No significance band is defined for these weights."
          />
        </div>
      </Section>

      <Section
        title="Which orders did the GPAC tables suggest?"
        finding="The G-GPAC is built from the impulse response and points to the transfer-function orders; the H-GPAC is built from the autocorrelation of what the input leaves unexplained and points to the noise-model orders. They proposed candidates; the order was then chosen by BIC on the fitting window, subject to residual checks."
      >
        {data.gpac[scale] ? (
          <>
            <GpacTable gpac={data.gpac[scale].G} caption={`G-GPAC (transfer function), ${scaleLabel(scale)} scale`} />
            <GpacTable gpac={data.gpac[scale].H} caption={`H-GPAC (noise model), ${scaleLabel(scale)} scale`} />
          </>
        ) : null}
      </Section>

      <Section title="Are the Box–Jenkins residuals white?" finding={<ResidualFinding rows={residualTests} />}>
        <DataTable
          label={`Residual tests for ${model}, ${scaleLabel(scale)} scale`}
          caption="Q and LB test residual autocorrelation; S tests cross-correlation between residuals and the prewhitened input at nonnegative lags, and the two-sided S also at negative lags."
          rows={residualTests}
          columns={[
            { key: 'split', label: 'Window', value: (row) => (text(row, 'split') === 'fit' ? 'Fit (Days 1–3)' : 'Validation (Day 4)'), rowHeader: true },
            { key: 'lag', label: 'Lags', value: (row) => num(row, 'lag'), numeric: true, digits: 0 },
            { key: 'n', label: 'n', value: (row) => num(row, 'n'), numeric: true, render: (row) => formatCount(num(row, 'n') ?? 0) },
            { key: 'q', label: 'Q p', value: (row) => num(row, 'Q_p'), numeric: true, render: (row) => fmtP(num(row, 'Q_p')) },
            { key: 'lb', label: 'LB p', value: (row) => num(row, 'LB_p'), numeric: true, render: (row) => fmtP(num(row, 'LB_p')) },
            { key: 's', label: 'S p', value: (row) => num(row, 'S_p'), numeric: true, render: (row) => fmtP(num(row, 'S_p')) },
            {
              key: 's2',
              label: 'Two-sided S p (nominal)',
              value: (row) => num(row, 'S_two_sided_p_nominal'),
              numeric: true,
              render: (row) => <span className={(num(row, 'S_two_sided_p_nominal') ?? 1) < 0.05 ? styles.negative : undefined}>{fmtP(num(row, 'S_two_sided_p_nominal'))}</span>,
            },
          ]}
          rowKey={(row) => `${text(row, 'split')}|${num(row, 'lag')}`}
        />
        <InnovationFigures scale={scale} />
      </Section>

      <NotSelected data={data} />

      <DisclosureGroup>
        <Disclosure title="How the innovations are computed">
          <div className={styles.equations}>
            <p>Given estimated polynomials, the innovations are recovered by filtering the observed output and input:</p>
            <BlockMath tex={INNOVATION} />
            <p>
              These innovations are conditional on the observed input at time <InlineMath tex="t" />. Strict validation first forecasts that input and includes the resulting error.
            </p>
          </div>
        </Disclosure>
        <Disclosure title="Notes recorded with the Box–Jenkins run">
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

function ResidualFinding({ rows }: { rows: BoxJenkinsResponse['residual_tests'] }) {
  const autocorrelation = rows.every((row) => (num(row, 'LB_p') ?? 0) >= 0.05)
  const twoSided = rows.filter((row) => (num(row, 'S_two_sided_p_nominal') ?? 1) < 0.05)
  return (
    <>
      {autocorrelation ? 'Mostly. The Ljung–Box test does not reject white noise in either window. ' : 'Not fully. The Ljung–Box test rejects in at least one window. '}
      {twoSided.length
        ? `The two-sided cross-correlation test does reject in ${twoSided.length} of ${rows.length} checks (${twoSided.map((row) => `${text(row, 'split')} lag ${num(row, 'lag')}: ${phraseP(num(row, 'S_two_sided_p_nominal'))}`).join(', ')}). That points to correlation at negative lags, where the output leads the input, which a one-directional transfer function does not model.`
        : 'The residuals are also uncorrelated with the prewhitened input.'}
    </>
  )
}

function NotSelected({ data }: { data: BoxJenkinsResponse }) {
  const comparison = useComparison('strict_validation', 15)
  const rows = comparison.data?.rows.filter((row) => row.selection_pool && !row.redundant) ?? []
  const ordered = [...rows].sort((a, b) => (a.metrics.RMSE ?? Infinity) - (b.metrics.RMSE ?? Infinity))
  const bj = ordered.find((row) => row.model === data.retained_model && row.scale === data.retained_scale)
  const selected = ordered.find((row) => row.selected)
  const rank = bj ? ordered.indexOf(bj) + 1 : null
  const [scale, setScale] = useState(data.retained_scale)
  const scales = [...new Set(data.candidates.map((row) => text(row, 'scale')))]

  return (
    <Section
      title="Why was it not selected?"
      finding={
        bj && selected ? (
          <>
            It competed in the same pool and lost on the selection criterion. With the input forecast rather than observed, its strict Day 4 15-minute RMSE was {fmt(bj.metrics.RMSE)}, ranking {rank} of {ordered.length}, against {fmt(selected.metrics.RMSE)} for the selected SARIMA. The rule used RMSE alone, but the diagnostics would not have argued for it either: the input filter failed on Day 4 and the two-sided cross-correlation test rejected.
          </>
        ) : (
          'It competed in the same strict validation pool as the selected model.'
        )
      }
    >
      {comparison.isError ? <SeriesError onRetry={() => void comparison.refetch()} /> : null}
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Candidates on scale</span>
          <SegmentedControl label="Candidate scale" value={scale} options={scales.map((value) => ({ value, label: scaleLabel(value) }))} onChange={setScale} />
        </div>
      </div>
      <DataTable
        label={`Box–Jenkins candidates, ${scaleLabel(scale)} scale`}
        caption="Every order fitted on the training window. BIC compares orders within one scale only. RMSE is strict 15-minute validation and was reported, not used to choose the training representative."
        rows={data.candidates.filter((row) => text(row, 'scale') === scale)}
        columns={[
          { key: 'model', label: 'Order', value: (row) => text(row, 'model'), rowHeader: true },
          { key: 'k', label: 'Parameters', value: (row) => num(row, 'n_parameters'), numeric: true, digits: 0 },
          { key: 'bic', label: 'BIC', value: (row) => num(row, 'BIC'), numeric: true },
          { key: 'fit', label: 'Passes fit checks', value: (row) => flag(row, 'fit_pass') },
          { key: 'val', label: 'Passes validation checks', value: (row) => flag(row, 'validation_pass') },
          { key: 'input', label: 'Input filter passes', value: (row) => flag(row, 'input_fit_pass') },
          { key: 'rmse', label: 'RMSE, 15 min', value: (row) => num(row, 'RMSE_15'), numeric: true },
        ]}
        rowKey={(row) => text(row, 'model')}
        highlight={(row) => text(row, 'model') === data.scales[scale]?.training_representative}
        initialSort={{ key: 'bic', direction: 'ascending' }}
        pageSize={10}
        exportName={`cloudcast-bj-candidates-${scale}.csv`}
      />
      <p className={styles.note}>
        The highlighted row is the training representative: the lowest-BIC order that passed the residual checks on the fitting window. Day 4 had already been used once when this refinement was run, so its validation results are not independent confirmation.
      </p>
    </Section>
  )
}

function InnovationFigures({ scale }: { scale: string }) {
  const query = useBjInnovations(scale)
  if (query.isError) return <SeriesError onRetry={() => void query.refetch()} />
  if (!query.data) return <p className={styles.note}>Loading the innovations.</p>
  return <InnovationCharts body={query.data} />
}

function InnovationCharts({ body }: { body: BjInnovationsResponse }) {
  const blocks = [
    { key: 'fit', label: 'fit window', block: body.fit },
    { key: 'validation', label: 'Day 4', block: body.validation },
  ]
  return (
    <>
      <div className={styles.pair}>
        {blocks.map(({ key, label, block }) => (
          <LagFigure
            key={`acf-${key}`}
            title={`Innovation ACF, ${label}`}
            lags={block.acf.map((_, index) => index + 1)}
            values={block.acf}
            bound={block.bound}
            yTitle="ACF"
            fileName={`cloudcast-bj-innovation-acf-${body.scale}-${key}.csv`}
            caption={<>{formatCount(block.n)} observations. The dashed lines mark <InlineMath tex={String.raw`\pm 1.96/\sqrt{n}`} />.</>}
          />
        ))}
      </div>
      <div className={styles.pair}>
        {blocks.map(({ key, label, block }) => (
          <LagFigure
            key={`ccf-${key}`}
            title={`Innovation–input CCF, ${label}`}
            lags={body.ccf_lags}
            values={block.ccf}
            bound={block.bound}
            yTitle="CCF"
            fileName={`cloudcast-bj-innovation-ccf-${body.scale}-${key}.csv`}
            caption="Correlation between innovations and the prewhitened input; positive lags mean the input leads."
          />
        ))}
      </div>
      <p className={styles.note}>{body.note} Unit: {body.unit}.</p>
    </>
  )
}

type LagFigureProps = {
  title: string
  lags: number[]
  values: Series
  bound: number | null
  yTitle: string
  fileName: string
  caption: ReactNode
}

function LagFigure({ title, lags, values, bound, yTitle, fileName, caption }: LagFigureProps) {
  const palette = useChartTheme()
  const layout = useMemo(() => lagLayout(palette, 'Lag (minutes)', yTitle, bandShapes(bound, palette)), [bound, palette, yTitle])
  return (
    <div className={styles.figure}>
      <h3 className={styles.figureTitle}>{title}</h3>
      <InteractiveChart
        data={[correlationBars(lags, values, palette.series[0], yTitle, yTitle)]}
        layout={layout}
        viewKey={`${fileName}|${palette.canvas}`}
        height={280}
        emptyLabel="Nothing was saved for this view."
        exportCsv={{
          fileName,
          headers: ['lag', yTitle.toLowerCase()],
          rows: () => lags.map((lag, index) => [lag, values[index] ?? null]),
          available: lags.length > 0,
        }}
      />
      <p className={styles.caption}>{caption}</p>
    </div>
  )
}
