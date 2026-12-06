import { useMemo, useState } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { bandShapes, correlationBars, lagLayout } from '../../components/research/charts.ts'
import { DataTable } from '../../components/research/DataTable.tsx'
import { GpacTable } from '../../components/research/GpacTable.tsx'
import { QueryView } from '../../components/research/QueryView.tsx'
import { fmt } from '../../components/research/researchFormat.ts'
import { Section, Sections } from '../../components/research/Section.tsx'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { useCorrelations, useIdentification } from '../../services/queries.ts'
import type { CorrelationResponse, IdentificationResponse } from '../../types/research.ts'
import { formatCount } from '../../utils/format.ts'
import { formatSpan } from '../../utils/time.ts'

const GPAC_DENOMINATOR = String.raw`D_{jk}=\begin{bmatrix}\rho(j)&\rho(j-1)&\cdots&\rho(j-k+1)\\\rho(j+1)&\rho(j)&\cdots&\rho(j-k+2)\\\vdots&\vdots&\ddots&\vdots\\\rho(j+k-1)&\rho(j+k-2)&\cdots&\rho(j)\end{bmatrix}`
const GPAC_RATIO = String.raw`\phi_{jk}=\frac{\det N_{jk}}{\det D_{jk}},\qquad N_{jk}=D_{jk}\ \text{with its last column replaced by}\ \bigl(\rho(j+1),\ldots,\rho(j+k)\bigr)^{\top}`
const BAND = String.raw`\pm\frac{1.96}{\sqrt{n}}`

type Range = 'short' | 'full'

function orderLabel(row: IdentificationResponse['candidates'][number]): string {
  if (row.family === 'ARMA') return `ARMA(${row.p},${row.q})`
  if (row.family === 'ARIMA') return `ARIMA(${row.p},${row.d},${row.q})`
  return `SARIMA(${row.p},${row.d},${row.q})(${row.P},${row.D},${row.Q})[${row.s}]`
}

export function IdentificationTab() {
  const query = useIdentification()
  return (
    <QueryView query={query} label="Loading order identification" title="Order identification results are unavailable">
      {(data) => <Identification data={data} />}
    </QueryView>
  )
}

function Identification({ data }: { data: IdentificationResponse }) {
  const [series, setSeries] = useState('log_diff')
  const [gpacSeries, setGpacSeries] = useState('log_diff')
  const correlations = useCorrelations(series)
  const labels = Object.fromEntries(data.series.map((item) => [item.key, item.label]))
  const gpac = data.gpac[gpacSeries]
  const primary = data.candidates.find((row) => row.role === 'primary' && row.series === 'log_diff')
  const seasonal = data.seasonal_lags.filter((row) => row.series === series)
  const stability = data.gpac_stability.filter((row) => row.series === gpacSeries)
  const maxChange = stability.reduce((largest, row) => Math.max(largest, row.absolute_change ?? 0), 0)

  return (
    <Sections>
      <Section
        title="What do the autocorrelations say about model order?"
        finding={<CorrelationFinding body={correlations.data} />}
      >
        <div className={styles.controls}>
          <Select
            label="Series"
            id="identification-series"
            value={series}
            options={data.series.map((item) => ({ value: item.key, label: item.label }))}
            onChange={(event) => setSeries(event.target.value)}
          />
        </div>
        {correlations.isError ? <SeriesError onRetry={() => void correlations.refetch()} /> : null}
        {correlations.data ? <CorrelationFigures body={correlations.data} loading={correlations.isPlaceholderData} /> : null}
        <p className={styles.note}>
          Sample: {data.sample.label}, {formatCount(data.sample.rows)} minutes
          {data.sample.start && data.sample.end ? ` (${formatSpan(data.sample.start, data.sample.end)})` : ''}. Validation and test days were not read. Daily seasonal lags sit at multiples of {formatCount(data.seasonal_period)} minutes.
        </p>
      </Section>

      <Section
        title="Is there a daily seasonal correlation?"
        finding={<SeasonalFinding data={data} />}
      >
        <DataTable
          label="Correlation near seasonal lags"
          caption={`${labels[series] ?? series}. The ACF uses the whole-sample normalization; the pairwise Pearson correlation uses only overlapping pairs and is a separate descriptive statistic.`}
          rows={seasonal}
          columns={[
            { key: 'lag', label: 'Lag (min)', value: (row) => row.lag, numeric: true, render: (row) => formatCount(row.lag) },
            { key: 'acf', label: 'ACF', value: (row) => row.ACF, numeric: true, digits: 4 },
            { key: 'pearson', label: 'Pairwise Pearson', value: (row) => row.pairwise_Pearson, numeric: true, digits: 4 },
            { key: 'pairs', label: 'Overlapping pairs', value: (row) => row.overlap_pairs, numeric: true, render: (row) => formatCount(row.overlap_pairs) },
          ]}
          rowKey={(row) => `${row.series}-${row.lag}`}
        />
      </Section>

      <Section
        title="What does the GPAC table suggest?"
        finding={
          primary
            ? `For the log first difference, the recorded evidence is: ${primary.evidence.charAt(0).toLowerCase()}${primary.evidence.slice(1)}. A row of near-zero values at j = 1 is the GPAC signature of a first-order moving-average term with no autoregressive part.`
            : data.gpac_rule
        }
      >
        <div className={styles.controls}>
          <div className={styles.field}>
            <span>GPAC series</span>
            <SegmentedControl
              label="GPAC series"
              value={gpacSeries}
              options={Object.entries(data.gpac).map(([key, block]) => ({ value: key, label: block.label }))}
              onChange={setGpacSeries}
            />
          </div>
        </div>
        {gpac ? <GpacTable gpac={gpac} status={gpac.status} caption={`GPAC, ${gpac.label}: rows j (moving-average order), columns k (autoregressive order)`} /> : null}
        <p className={styles.note}>
          {data.gpac_rule} {stability.length ? `Recomputing on the first two days changed no cell by more than ${fmt(maxChange, 3)}.` : ''}
        </p>
      </Section>

      <Section
        title="Which candidate orders were carried forward?"
        finding={`${data.candidates.length} specifications were proposed for estimation. The ACF, PACF, and GPAC only proposed them; the final model was chosen later by strict validation RMSE among the estimated candidates.`}
      >
        <DataTable
          label="Candidate model orders"
          rows={data.candidates}
          columns={[
            { key: 'order', label: 'Specification', value: orderLabel, rowHeader: true },
            { key: 'series', label: 'Fitted to', value: (row) => labels[row.series] ?? row.series },
            { key: 'role', label: 'Role', value: (row) => row.role.charAt(0).toUpperCase() + row.role.slice(1) },
            { key: 'evidence', label: 'Evidence recorded', value: (row) => row.evidence, wrap: true, sortable: false },
          ]}
          rowKey={(row) => orderLabel(row) + row.series}
        />
        <p className={styles.note}>
          Differencing comes from the stationarity results: one regular difference (d = 1) is enough, and ARMA on first differences is the same model as ARIMA with d = 1 on levels. The seasonal period is fixed at one day, {formatCount(data.seasonal_period)} minutes; with only three identification days, high-order seasonal terms cannot be identified reliably.
        </p>
      </Section>

      <DisclosureGroup>
        <Disclosure title="How the GPAC and the confidence band are computed">
          <div className={styles.equations}>
            <p>Each GPAC cell is a ratio of determinants built from the sample autocorrelations ρ.</p>
            <BlockMath tex={GPAC_DENOMINATOR} />
            <BlockMath tex={GPAC_RATIO} />
            <p>
              For an ARMA(p, q) process, column k = p is roughly constant from row j = q downward, and row j = q is roughly zero to the right of that column. Cells whose denominator matrix is numerically unstable are left empty rather than shown as zero.
            </p>
            <p>The dashed lines on the correlation charts are the approximate 95% band for white noise, with n the number of observations in the series:</p>
            <BlockMath tex={BAND} />
            <p>The band is a convention for reading the plots, not a joint test across lags.</p>
          </div>
        </Disclosure>
        <Disclosure title="Notes recorded with the identification run">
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

function SeasonalFinding({ data }: { data: IdentificationResponse }) {
  const daily = (series: string) => data.seasonal_lags.find((row) => row.series === series && row.lag === data.seasonal_period)
  const diff = daily('diff')
  const logDiff = daily('log_diff')
  const double = daily('double_diff')
  const logDouble = daily('log_double_diff')
  if (!diff || !logDiff || !double || !logDouble) return <>Autocorrelations near the daily lags are listed below.</>
  const band = 1.96 / Math.sqrt(diff.overlap_pairs + diff.lag)
  return (
    <>
      Weakly. For the first-differenced series, the autocorrelation exactly one day back is small and positive ({fmt(diff.ACF, 3)} raw, {fmt(logDiff.ACF, 3)} log, against a white-noise band of about ±{fmt(band, 3)}), while the neighbouring lags are slightly negative. After an extra daily seasonal difference it turns clearly negative ({fmt(double.ACF, 3)} raw, {fmt(logDouble.ACF, 3)} log), a sign of overdifferencing. That is why a seasonal autoregressive term without seasonal differencing was explored, and a seasonal difference was kept only as a sensitivity check.
    </>
  )
}

function CorrelationFinding({ body }: { body: CorrelationResponse | undefined }) {
  if (!body) return <>Loading the selected series.</>
  const at = (lag: number) => {
    const index = body.acf.lags.indexOf(lag)
    return index >= 0 ? body.acf.values[index] : null
  }
  const lag1 = at(1)
  const daily = at(body.seasonal_period)
  return (
    <>
      For the {body.label.toLowerCase()}, the lag-1 autocorrelation is {fmt(lag1, 3)} and the one-day lag ({formatCount(body.seasonal_period)} minutes) is {fmt(daily, 3)}, against a white-noise band of ±{fmt(body.bound, 3)} using {formatCount(body.n)} observations.
      {body.series === 'log_diff' || body.series === 'diff'
        ? ' A single strong negative spike at lag 1 followed by small values is the pattern of a first-order moving-average term.'
        : ''}
    </>
  )
}

function CorrelationFigures({ body, loading }: { body: CorrelationResponse; loading: boolean }) {
  const palette = useChartTheme()
  const [range, setRange] = useState<Range>('short')

  const acf = useMemo(() => {
    const limit = range === 'short' ? 60 : Infinity
    const lags: number[] = []
    const values: Array<number | null> = []
    body.acf.lags.forEach((lag, index) => {
      if (lag >= 1 && lag <= limit) {
        lags.push(lag)
        values.push(body.acf.values[index])
      }
    })
    return { lags, values }
  }, [body, range])

  const acfLayout = useMemo(() => {
    const shapes = bandShapes(body.bound, palette)
    if (range === 'full') {
      for (const lag of [body.seasonal_period, body.seasonal_period * 2]) {
        shapes.push({ type: 'line', xref: 'x', yref: 'paper', x0: lag, x1: lag, y0: 0, y1: 1, line: { color: palette.grid, width: 1 } })
      }
    }
    return lagLayout(palette, 'Lag (minutes)', 'ACF', shapes)
  }, [body, palette, range])

  const pacfLayout = useMemo(() => lagLayout(palette, 'Lag (minutes)', 'PACF', bandShapes(body.bound, palette)), [body.bound, palette])

  return (
    <div className={styles.pair}>
      <div className={styles.figure}>
        <h3 className={styles.figureTitle}>Autocorrelation (ACF), {body.label.toLowerCase()}</h3>
        <InteractiveChart
          data={[correlationBars(acf.lags, acf.values, palette.series[0], 'ACF', 'ACF')]}
          layout={acfLayout}
          viewKey={`${body.series}|${range}|${palette.canvas}`}
          height={320}
          emptyLabel="No autocorrelations were saved for this series."
          exportCsv={{
            fileName: `cloudcast-acf-${body.series}.csv`,
            headers: ['lag', 'acf'],
            rows: () => body.acf.lags.map((lag, index) => [lag, body.acf.values[index]]),
            available: !loading,
          }}
          toolbar={
            <SegmentedControl
              label="Lags shown"
              value={range}
              options={[
                { value: 'short', label: 'Lags 1–60' },
                { value: 'full', label: `All ${formatCount(Math.max(...body.acf.lags))}` },
              ]}
              onChange={(value) => setRange(value as Range)}
            />
          }
        />
        <p className={styles.caption}>
          {range === 'full' ? 'Vertical lines mark the one-day and two-day lags. ' : ''}
          {body.acf_convention}. The dashed lines mark <InlineMath tex={String.raw`\pm 1.96/\sqrt{n}`} />.
        </p>
      </div>
      <div className={styles.figure}>
        <h3 className={styles.figureTitle}>Partial autocorrelation (PACF), {body.label.toLowerCase()}</h3>
        <InteractiveChart
          data={[correlationBars(body.pacf.lags.filter((lag) => lag >= 1), body.pacf.values.slice(body.pacf.lags[0] === 0 ? 1 : 0), palette.series[1], 'PACF', 'PACF')]}
          layout={pacfLayout}
          viewKey={`${body.series}|${palette.canvas}`}
          height={320}
          emptyLabel="No partial autocorrelations were saved for this series."
          exportCsv={{
            fileName: `cloudcast-pacf-${body.series}.csv`,
            headers: ['lag', 'pacf'],
            rows: () => body.pacf.lags.map((lag, index) => [lag, body.pacf.values[index]]),
            available: !loading,
          }}
        />
        <p className={styles.caption}>{body.pacf_convention}. The PACF was saved only to lag 60.</p>
      </div>
    </div>
  )
}
