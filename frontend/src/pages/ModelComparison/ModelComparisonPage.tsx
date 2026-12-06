import { useState } from 'react'

import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { modelSpecification } from '../../components/math/expressions.ts'
import { horizonLabel } from '../../components/research/researchFormat.ts'
import { ResearchHeader } from '../../components/research/Section.tsx'
import { SeriesError } from '../../components/research/SeriesError.tsx'
import styles from '../../components/research/Research.module.css'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { LoadingState } from '../../components/ui/LoadingState.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { TabPanel, Tabs, type TabItem } from '../../components/ui/Tabs.tsx'
import { useDocumentTitle } from '../../hooks/useDocumentTitle.ts'
import { useComparison } from '../../services/queries.ts'
import { ComparisonTable } from './ComparisonTable.tsx'
import { FixedOriginMode } from './FixedOriginMode.tsx'
import { HORIZONS } from './performance.ts'
import { StrictTestMode } from './StrictTestMode.tsx'
import { StrictValidationMode } from './StrictValidationMode.tsx'

type Mode = 'validation' | 'test' | 'fixed'

const MODES: Array<TabItem<Mode> & { note: string }> = [
  {
    id: 'validation',
    label: 'Strict validation',
    note: 'Day 4, scored with coefficients estimated on Days 1–3. This is the only evaluation used to choose the model.',
  },
  {
    id: 'test',
    label: 'Rolling-origin test',
    note: 'Day 5, forecasting again from every minute with coefficients refit on Days 1–4. The model was already chosen.',
  },
  {
    id: 'fixed',
    label: 'Fixed-origin test',
    note: 'Day 5 from a single origin: one 1,440-step path with no updating. A harder, separate design.',
  },
]

const RMSE = String.raw`\mathrm{RMSE}=\sqrt{\frac{1}{n}\sum_{t=1}^{n}\left(y_t-\hat{y}_t\right)^{2}}`
const MAE = String.raw`\mathrm{MAE}=\frac{1}{n}\sum_{t=1}^{n}\left|y_t-\hat{y}_t\right|`
const SMAPE = String.raw`\mathrm{sMAPE}=\frac{200}{n}\sum_{t=1}^{n}\frac{\left|y_t-\hat{y}_t\right|}{\left|y_t\right|+\left|\hat{y}_t\right|}`
const BIAS = String.raw`\mathrm{Bias}=\frac{1}{n}\sum_{t=1}^{n}\left(y_t-\hat{y}_t\right)`
const IMPROVEMENT = String.raw`\text{Improvement}=100\times\frac{\mathrm{RMSE}_{\text{reference}}-\mathrm{RMSE}_{\text{model}}}{\mathrm{RMSE}_{\text{reference}}}`

export default function ModelComparisonPage() {
  useDocumentTitle('Model performance')
  const [mode, setMode] = useState<Mode>('validation')
  const active = MODES.find((item) => item.id === mode) ?? MODES[0]

  return (
    <div className={styles.page}>
      <ResearchHeader
        title="Model performance"
        lede="Rolling-origin evaluation starts a new forecast each minute. Fixed-origin evaluation follows one forecast across the full day. RMSE, MAE, and bias are in generated tokens per minute on the raw scale. sMAPE and relative improvement are percentages."
        facts={[
          { label: 'Selected model', value: <><InlineMath tex={modelSpecification} />, raw scale</> },
          { label: 'Selection rule', value: 'Lowest strict Day 4 RMSE at 15 minutes' },
          { label: 'Candidates in the pool', value: 'Nine statistical models' },
          { label: 'Horizons reported', value: '1, 15, 30 and 60 minutes' },
        ]}
      />
      <Tabs idPrefix="performance" label="Evaluation design" items={MODES} value={mode} onChange={setMode} />
      <p className={styles.modeNote}>{active.note}</p>
      <TabPanel idPrefix="performance" value={mode}>
        {mode === 'validation' ? <StrictValidationMode /> : null}
        {mode === 'test' ? <StrictTestMode /> : null}
        {mode === 'fixed' ? <FixedOriginMode /> : null}
      </TabPanel>

      <div className={styles.trailer}>
        <DisclosureGroup>
          <Disclosure title="Target-aligned validation (feature-selection design, not comparable)">
            <TargetAligned />
          </Disclosure>
          <Disclosure title="How the metrics are defined">
            <div className={styles.equations}>
              <p>
                The formulas compare recorded demand <InlineMath tex="y_t" /> and predicted demand <InlineMath tex={String.raw`\hat y_t`} /> over <InlineMath tex="n" /> scored targets. The count varies by horizon because only targets on the evaluation day are scored.
              </p>
              <BlockMath tex={RMSE} />
              <BlockMath tex={MAE} />
              <BlockMath tex={SMAPE} />
              <BlockMath tex={BIAS} />
              <p>A positive bias means the forecasts were too low on average. Improvement compares a model with a named reference:</p>
              <BlockMath tex={IMPROVEMENT} />
              <p>
                Log-scale models are scored after transforming their forecasts back to tokens, without a bias correction, so every row in these tables is on the same raw scale. Fit criteria such as log-scale sums of squares are not comparable with raw-scale ones and are not shown here.
              </p>
            </div>
          </Disclosure>
        </DisclosureGroup>
      </div>
    </div>
  )
}

function TargetAligned() {
  const [horizon, setHorizon] = useState(15)
  const query = useComparison('target_aligned_validation', horizon)
  return (
    <div className={styles.section}>
      <p className={styles.note}>
        Feature selection scored regressions on Day 4 targets, so for horizons longer than one minute some forecast origins fall at the end of Day 3. Because the origins differ from strict validation, these numbers cannot be compared with the tabs above and played no part in choosing the forecasting model. The written report's regression table quotes an earlier target-aligned run; the values here are from the saved feature-selection outputs.
      </p>
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Horizon</span>
          <SegmentedControl
            label="Target-aligned horizon"
            value={String(horizon)}
            options={HORIZONS.map((value) => ({ value: String(value), label: `${value} min` }))}
            onChange={(value) => setHorizon(Number(value))}
          />
        </div>
      </div>
      {query.isError ? <SeriesError onRetry={() => void query.refetch()} /> : null}
      {query.isPending ? <LoadingState label="Loading target-aligned results" /> : null}
      {query.data ? (
        <ComparisonTable
          rows={query.data.rows}
          label={`Target-aligned validation at ${horizonLabel(horizon)}`}
          caption={`Target-aligned validation, ${horizonLabel(horizon)}. ${query.data.note} Regression bias was not saved for this design.`}
          exportName={`cloudcast-target-aligned-h${horizon}.csv`}
        />
      ) : null}
    </div>
  )
}
