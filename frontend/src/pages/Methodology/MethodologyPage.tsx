import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { modelSpecification } from '../../components/math/expressions.ts'
import { DataTable } from '../../components/research/DataTable.tsx'
import { ResearchReport } from '../../components/research/ResearchReport.tsx'
import { fmt } from '../../components/research/researchFormat.ts'
import { ResearchHeader, Section, Sections } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { TextLink } from '../../components/ui/Button.tsx'
import { useDocumentTitle } from '../../hooks/useDocumentTitle.ts'
import { datasetLicenseUrl, datasetPaperUrl, datasetUrl, repositoryUrl } from '../../projectLinks.ts'
import { useComparison, useParameters } from '../../services/queries.ts'
import { relative } from '../ModelComparison/performance.ts'

const MODEL_EQUATION = String.raw`\left(1-\Phi_1 B^{1440}\right)(1-B)\,y_t=\left(1+\theta_1 B\right)\varepsilon_t`

const WINDOWS = [
  { window: 'Days 1–3', dates: '12–14 May 2024', minutes: 4320, role: 'Identify orders and estimate every candidate model' },
  { window: 'Day 4', dates: '15 May 2024', minutes: 1440, role: 'Strict validation; the only data used to choose the model' },
  { window: 'Days 1–4', dates: '12–15 May 2024', minutes: 5760, role: 'Refit the chosen model for the published forecast and the test' },
  { window: 'Day 5', dates: '16 May 2024', minutes: 1440, role: 'Final rolling and fixed-origin tests after selection' },
]

const PIPELINE: Array<{ step: string; detail: string; to?: string }> = [
  { step: 'Build the dataset', detail: 'Aggregate the code and conversation request traces to one row per minute and check timestamps, totals, and spacing.', to: '/data' },
  { step: 'Describe and test for stationarity', detail: 'Summaries, then ADF and KPSS tests on the raw, log, and differenced series.', to: '/analysis' },
  { step: 'Decompose', detail: 'STL decomposition with a one-day period, on the raw and log scales.', to: '/analysis' },
  { step: 'Fit reference models', detail: 'Average, naive, drift, seasonal naive, moving-average, and exponential-smoothing baselines, plus Holt–Winters.', to: '/models' },
  { step: 'Select regression features', detail: 'Correlation screening, collinearity checks, VIF, principal components, and backward elimination for lagged-feature regressions.', to: '/analysis' },
  { step: 'Identify model orders', detail: 'ACF, PACF, and GPAC on differenced series to propose ARIMA and seasonal ARIMA candidates.', to: '/analysis' },
  { step: 'Estimate', detail: 'A Levenberg–Marquardt routine on conditional least squares, from four starting points per model.', to: '/diagnostics' },
  { step: 'Try a transfer-function model', detail: 'A Box–Jenkins model with conversation requests as an input, after prewhitening.', to: '/diagnostics' },
  { step: 'Check residuals', detail: 'Whiteness, bias, variance growth, and pole–zero cancellation for every retained model.', to: '/diagnostics' },
  { step: 'Select and test', detail: 'Choose by strict Day 4 validation RMSE, then score the choice on Day 5 with rolling and fixed origins.', to: '/models' },
]

const LIMITATIONS = [
  'The five days support describing a daily cycle within this trace. Weekly and longer-term workload patterns require a longer observation window.',
  'There is a single validation day and a single test day. Day 4 was also used while refining the models, so validation gaps are descriptive rather than independent evidence.',
  'The selected model’s errors remain autocorrelated, so it does not capture every regularity in the series.',
  'No prediction intervals are published. The saved outputs contain point forecasts only, and the residual checks undermine the usual interval formulas.',
  'Generated-token demand is a workload proxy. Estimating GPU utilization, infrastructure capacity, or hardware requirements would require separate measurements.',
  'The data are a historical May 2024 trace replayed by the application, not live telemetry from Azure.',
  'Log-scale forecasts are transformed back without a bias correction.',
]

const FUTURE = [
  'Longer traces that span several weeks, so weekly seasonality and multiple seasonal periods can be modeled.',
  'Forecast intervals calibrated on held-out errors, for example by bootstrapping residual paths.',
  'Joint models in which inputs such as request counts are forecast together with token demand.',
  'Translating token forecasts into capacity terms using measured throughput per accelerator.',
  'Rolling re-estimation, so coefficients adapt as the workload changes.',
]

export default function MethodologyPage() {
  useDocumentTitle('About the research')

  return (
    <div className={styles.page}>
      <ResearchHeader
        title="About the research"
        lede="CloudCast studies inference demand using token counts grouped by request arrival minute. It examines how demand varied in the Azure trace and how far ahead classical time series models could forecast it. The application presents the saved research and replays forecasts with frozen parameters."
        facts={[
          { label: 'Author', value: 'Syed Ibrahim Hamza' },
          { label: 'Instructor', value: 'Dr. Reza Jafari' },
          { label: 'Course', value: 'DATS 6313, Time Series Analysis and Modeling' },
          { label: 'Institution', value: 'The George Washington University' },
        ]}
      />

      <ResearchReport />

      <div className={styles.trailer}>
        <Sections>
          <Section
            title="Why forecast inference demand?"
            finding="Serving a language model takes accelerators that are expensive to keep idle and slow to add. If demand can be anticipated minutes to an hour ahead, capacity can be scaled before load arrives rather than after latency suffers."
          >
            <div className={styles.prose}>
              <p>
                The five observed days show a daily cycle and minute-to-minute persistence. This study tests how well classical time series models forecast those movements within this short trace.
              </p>
            </div>
          </Section>

          <Section
            title="The problem and the objectives"
            finding="Forecast total generated tokens per minute at horizons of 1, 15, 30, and 60 minutes, using only information available at the moment of forecasting."
          >
            <div className={styles.prose}>
              <ul>
                <li>Characterize the series: its trend, daily seasonality, variance, and stationarity.</li>
                <li>Build a ladder of models, from simple baselines through regression, Holt–Winters, ARIMA, seasonal ARIMA, and a Box–Jenkins transfer-function model.</li>
                <li>Choose one model by a rule fixed in advance and evaluated on data the models were not fitted to.</li>
                <li>Evaluate the chosen model on Day 5 and report where simpler alternatives perform better.</li>
              </ul>
            </div>
          </Section>

          <Section
            title="The data"
            finding="The Azure LLM Inference Trace 2024, published by Microsoft Azure. It records individual requests to two production language-model services, one for code completion and one for conversation, with the number of context and generated tokens for each request."
          >
            <div className={styles.prose}>
              <p>
                CloudCast restricts both traces to their common five-day window, 12 to 16 May 2024, and aggregates requests and their context and generated tokens by UTC arrival minute. The result is 7,200 observations. Each request’s full token counts are assigned to its arrival minute. The trace provides no individual token generation timestamps.
              </p>
              <p>
                The target sums generated-token demand across both services. Conversation accounts for most of it. Request counts and context tokens are candidate predictors.
              </p>
            </div>
          </Section>

          <Section
            title="A strictly chronological design"
            finding="Final model selection uses strict Day 4 validation. Earlier baseline and regression experiments examined Day 5. The final Day 5 evaluations did not reselect the model."
          >
            <DataTable
              label="Data windows"
              rows={WINDOWS}
              columns={[
                { key: 'window', label: 'Window', value: (row) => row.window, rowHeader: true, sortable: false },
                { key: 'dates', label: 'Dates (UTC)', value: (row) => row.dates, sortable: false },
                { key: 'minutes', label: 'Minutes', value: (row) => row.minutes, numeric: true, render: (row) => row.minutes.toLocaleString('en-US'), sortable: false },
                { key: 'role', label: 'Role', value: (row) => row.role, wrap: true, sortable: false },
              ]}
              rowKey={(row) => row.window}
            />
            <p className={styles.note}>
              In strict validation, every forecast starts from an origin at or after the last minute of Day 3 and targets a minute in Day 4, with coefficients estimated on Days 1–3 only. A separate target-aligned design was used inside feature selection; its results are labeled and never mixed with the strict ones.
            </p>
          </Section>

          <Section title="How the analysis proceeded" finding="The study ran as fifteen scripts in sequence, each saving its results for the next. Grouped by purpose:">
            <ol className={styles.steps}>
              {PIPELINE.map((item) => (
                <li key={item.step}>
                  <strong>{item.step}.</strong> {item.detail} {item.to ? <TextLink to={item.to}>See the results</TextLink> : null}
                </li>
              ))}
            </ol>
          </Section>

          <FinalModel />

          <Findings />

          <Section title="Limitations" finding="The results are specific to a short, historical trace and should be read with these constraints in mind.">
            <div className={styles.prose}>
              <ul>
                {LIMITATIONS.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </Section>

          <Section title="Future work" finding="Directions that would address the main limitations.">
            <div className={styles.prose}>
              <ul>
                {FUTURE.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </Section>

          <Section title="Explore the application" finding="Each part of the study has its own page.">
            <div className={styles.links}>
              <TextLink to="/forecast">Forecast</TextLink>
              <TextLink to="/data">Explore Data</TextLink>
              <TextLink to="/analysis">Statistical Analysis</TextLink>
              <TextLink to="/models">Model Performance</TextLink>
              <TextLink to="/diagnostics">Model Diagnostics</TextLink>
            </div>
            <p className={styles.note}>
              Source code:{' '}
              <a className={styles.external} href={repositoryUrl} target="_blank" rel="noreferrer">
                github.com/ibrahimhamza01/CloudCast
              </a>
            </p>
          </Section>

          <Section title="Dataset attribution and references">
            <ol className={styles.references}>
              <li>
                Microsoft Azure. <a className={styles.external} href={datasetUrl}>Azure LLM Inference Trace 2024</a>. Azure Public Dataset. Licensed under <a className={styles.external} href={datasetLicenseUrl}>Creative Commons Attribution 4.0 International</a>. CloudCast uses the common five-day window and aggregates it by request arrival minute in UTC.
              </li>
              <li>
                J. Stojkovic, C. Zhang, Í. Goiri, J. Torrellas, and E. Choukse. DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency. IEEE International Symposium on High-Performance Computer Architecture (HPCA), 2025.{' '}
                <a className={styles.external} href={datasetPaperUrl} target="_blank" rel="noreferrer">
                  arXiv:2408.00741
                </a>
              </li>
            </ol>
          </Section>
        </Sections>
      </div>
    </div>
  )
}

function FinalModel() {
  const parameters = useParameters()
  const operational = parameters.data?.operational.parameters ?? []
  const theta = operational.find((row) => row.parameter === 'theta1')
  const phi = operational.find((row) => row.parameter === 'Phi1')
  return (
    <Section
      title="Model selection and the final model"
      finding="The raw-scale seasonal ARIMA had the lowest strict Day 4 RMSE at 15 minutes among nine retained statistical candidates. Baselines served as references. Earlier exploratory analysis also used log transformations."
    >
      <div className={styles.equations}>
        <BlockMath tex={MODEL_EQUATION} />
        <p>
          <InlineMath tex={modelSpecification} /> uses one regular difference, a one-minute moving-average term, and a seasonal autoregressive term one day back.
          {theta && phi ? <> Refit on Days 1–4, <InlineMath tex={String.raw`\theta_1=${fmt(theta.estimate, 4)}`} /> and <InlineMath tex={String.raw`\Phi_1=${fmt(phi.estimate, 4)}`} />. The Forecast page uses these operational coefficients.</> : null}
        </p>
      </div>
    </Section>
  )
}

function Findings() {
  const test15 = useComparison('strict_test_rolling', 15)
  const test60 = useComparison('strict_test_rolling', 60)
  const fixed = useComparison('fixed_origin_test', 1440)
  const best15 = test15.data?.rows
    .filter((row) => !row.redundant && row.metrics.RMSE !== null)
    .sort((a, b) => (a.metrics.RMSE ?? Infinity) - (b.metrics.RMSE ?? Infinity))[0]
  const reference15 = test15.data?.reference
  const reference60 = test60.data?.reference
  const referenceFixed = fixed.data?.reference
  const loading = 'loading'

  return (
    <Section title="What the study found" finding="A modest gain at the selection horizon, and clear limits beyond it.">
      <div className={styles.prose}>
        <ul>
          <li>
            On the test day, with rolling origins, the selected model’s 15-minute forecasts had {reference15 ? `${relative(reference15.improvement_percent)} ${reference15.baseline}` : loading}, the baseline that had done best on validation.
            {best15 && !best15.selected
              ? ` ${best15.family === 'Regression' ? `A lagged-feature regression (${best15.display_name})` : best15.display_name} scored lower still on that day, but it was not part of the selection pool, and test results do not change the selection.`
              : ''}
          </li>
          <li>
            At 60 minutes it had {reference60 ? `${relative(reference60.improvement_percent)} ${reference60.baseline}` : loading}
            {reference60?.baseline === 'Seasonal naive' ? ', which simply repeats the value from one day earlier' : ''}.
          </li>
          <li>
            Forecasting the whole test day from a single origin, it had {referenceFixed ? `${relative(referenceFixed.improvement_percent)} ${referenceFixed.baseline}` : loading}. Its strength is short-horizon updating, not day-ahead planning.
          </li>
          <li>The model’s residuals are not white noise, so some structure in the series remains unexplained.</li>
        </ul>
        <p>
          These results come from one test day. They describe how this model behaved on this trace and are not a general ranking of methods. Full tables are on the <TextLink to="/models">Model Performance</TextLink> page.
        </p>
      </div>
    </Section>
  )
}
