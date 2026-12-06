import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import {
  forecastDomain,
  forecastEquation,
  innovationEquation,
  lagPolynomial,
  modelSpecification,
  naiveEquation,
  seasonalNaiveEquation,
} from '../../components/math/expressions.ts'
import { Disclosure } from '../../components/ui/Disclosure.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { Hint } from '../../components/ui/Tooltip.tsx'
import { ApiError } from '../../services/api.ts'
import type { ParameterSet } from '../../types/api.ts'
import { queryClient } from '../../services/queryClient.ts'
import { useForecastState, useOverview } from '../../services/queries.ts'
import { formatUtc } from '../../utils/time.ts'
import {
  formatCoefficient,
  formatEstimate,
  modelLabel,
  SELECTED_MODEL,
  type EvaluationChoice,
  type ParameterSetName,
} from './forecastLogic.ts'
import styles from './ForecastLab.module.css'

export type ModelView =
  | { kind: 'generate'; parameterSet: ParameterSetName }
  | { kind: 'backtest' | 'replay'; choice: EvaluationChoice }

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

const PLACES = {
  generate: 'Generate Forecast',
  backtest: 'Rolling Backtest',
  replay: 'Historical Replay',
} as const

export function ModelDetails({ view }: { view: ModelView }) {
  const stateQuery = useForecastState()
  const overview = useOverview()
  const state = stateQuery.data
  const selectedSarima =
    view.kind === 'generate' || (view.choice.model === SELECTED_MODEL && view.choice.scale === 'raw')
  const regime: ParameterSetName =
    view.kind === 'generate' ? view.parameterSet : view.choice.split === 'test' ? 'operational' : 'validation'

  return (
    <Disclosure title="Model details">
      {stateQuery.isPending ? <p className={styles.notice} role="status">Loading the model specification.</p> : null}
      {stateQuery.isError ? (
        <ErrorState
          title="The model specification is unavailable"
          message={messageOf(stateQuery.error, 'The fitted model could not be loaded.')}
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['forecast-state'] })}
        />
      ) : null}
      {state ? (
        <div className={styles.modelBody}>
          <p className={styles.note}>{contextSentence(view, selectedSarima)}</p>
          {selectedSarima ? (
            <SarimaExplanation season={state.seasonal_period} scale={state.scale} />
          ) : (
            <ComparatorExplanation model={view.choice.model} scale={view.choice.scale} />
          )}
          <CoefficientTable
            operational={state.parameter_sets.operational}
            validation={state.parameter_sets.validation}
            active={selectedSarima ? regime : null}
          />
          {selectedSarima ? <SymbolList /> : null}
          <h3>Limitations</h3>
          <ul className={styles.limitList}>
            <li>
              {state.prediction_intervals_available
                ? 'Prediction intervals are available for this model.'
                : 'Prediction intervals were not produced. A confidence interval for a coefficient is not a forecast interval.'}
            </li>
            <li>The series is the May 2024 historical trace. CloudCast is not connected to live Azure infrastructure.</li>
            <li>Generated tokens per minute are not GPU utilization, and a forecast is not a capacity recommendation.</li>
            <li>A single starting point is not a rolling backtest. The fixed 1,440-step path is separate from the rolling evaluation.</li>
            <li>The study selected the raw SARIMA model on the 15-minute validation comparison. Test results were not used to reselect it, and it does not have the lowest error at every horizon.</li>
            <li>Longer single-origin forecasts are less reliable than the short-horizon rolling forecasts.</li>
            {overview.data?.whiteness?.whiteness_rejected ? (
              <li>Residual checks reject whiteness, so the selected model leaves some structure unexplained.</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </Disclosure>
  )
}

function contextSentence(view: ModelView, selectedSarima: boolean): string {
  const place = PLACES[view.kind]
  if (view.kind === 'generate') {
    const set = view.parameterSet === 'operational' ? 'operational' : 'validation'
    return `${place} is showing a forecast from the ${set} coefficients of the selected model.`
  }
  const day = view.choice.split === 'test' ? 'test day, 16 May 2024' : 'validation day, 15 May 2024'
  const name = modelLabel(view.choice.model, view.choice.scale, selectedSarima)
  const regime = view.choice.split === 'test' ? 'operational' : 'validation'
  if (selectedSarima) {
    return `${place} is showing the selected model’s ${view.choice.horizon}-minute forecasts on the ${day}. Those saved forecasts use the ${regime} coefficients.`
  }
  return `${place} is showing ${name} at a ${view.choice.horizon}-minute horizon on the ${day}. This is a saved comparison, not the selected model, and choosing it does not reselect the study’s model.`
}

function SarimaExplanation({ season, scale }: { season: number; scale: string }) {
  return (
    <>
      <h3>Specification</h3>
      <p>
        The selected model is <InlineMath tex={modelSpecification} /> on the {scale} generated-token scale. The seasonal period is {season.toLocaleString('en-US')} minutes, one day. The series is differenced once. A moving-average term uses the innovation at the starting point, and a seasonal autoregressive term uses the same minute one day earlier.
      </p>
      <h3>Lag polynomial</h3>
      <BlockMath tex={lagPolynomial} />
      <h3>Point forecast</h3>
      <BlockMath tex={forecastEquation} />
      <p>
        This closed form is the research forecast for <InlineMath tex={forecastDomain} />. <InlineMath tex="y_T" /> is the recorded value at the starting point, not a prediction. For a lead inside one season, the point forecast replaces every innovation after <InlineMath tex="T" /> with its conditional expectation of zero. The future innovations themselves are not known to be zero.
      </p>
      <h3>Conditional innovation</h3>
      <BlockMath tex={innovationEquation} />
      <p>
        This is the research recurrence on the recorded series. <InlineMath tex="\Delta y_t" /> is the first difference, seasonal increments before the series has a full day are zero, and the presample innovation is zero. The moving-average sign follows <InlineMath tex="(1+\theta_1 B)" /> in the lag polynomial.
      </p>
    </>
  )
}

function ComparatorExplanation({ model, scale }: { model: string; scale: string }) {
  const known = comparatorMath(model)
  return (
    <>
      <h3>Comparison forecast</h3>
      <p>
        {known?.prose ?? `${model} is a saved comparison forecast${scale === 'log' ? ' on the log scale' : ''}.`}
        {scale === 'log' ? ' The record uses the log modeling scale.' : ''}
      </p>
      {known?.tex ? <BlockMath tex={known.tex} /> : null}
      <p>
        The study’s selected model is <InlineMath tex={modelSpecification} /> on the raw scale. The comparison above is not that specification. Its coefficient estimates are listed separately below.
      </p>
    </>
  )
}

function comparatorMath(model: string): { prose: string; tex?: string } | null {
  if (model === 'Seasonal naive') {
    return {
      prose: 'The seasonal naive forecast repeats the recorded demand from the same minute one day earlier.',
      tex: seasonalNaiveEquation,
    }
  }
  if (model === 'Naive') {
    return {
      prose: 'The naive forecast repeats the recorded demand at the starting point for every lead.',
      tex: naiveEquation,
    }
  }
  if (model === 'Average') {
    return { prose: 'The historical average uses the mean of the recorded series available at the starting point.' }
  }
  if (model === 'Drift') {
    return { prose: 'The drift forecast extends a straight line through the first and last recorded values available at the starting point.' }
  }
  if (model === 'SMA 5') {
    return { prose: 'This forecast is the average of the five recorded minutes ending at the starting point.' }
  }
  if (model === 'SES 0.2') {
    return { prose: 'Simple exponential smoothing gives more weight to recent minutes. The smoothing weight in this record is 0.2.' }
  }
  if (model === SELECTED_MODEL) {
    return { prose: 'This saved record uses the selected SARIMA specification on a different modeling scale from the operational raw-scale model.' }
  }
  return null
}

function CoefficientTable({
  operational,
  validation,
  active,
}: {
  operational: ParameterSet
  validation: ParameterSet
  active: ParameterSetName | null
}) {
  return (
    <>
      <h3>{active ? 'Coefficient estimates' : 'Selected model estimates'}</h3>
      <p className={styles.note}>
        {active
          ? 'The highlighted set is the one used by the forecast or evaluation on screen. Values are shown to six significant digits.'
          : 'These estimates belong to the selected raw-scale SARIMA model. They are not parameters of the comparison forecast on screen. Values are shown to six significant digits.'}
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="srOnly">Operational and validation coefficient estimates</caption>
          <thead>
            <tr>
              <th scope="col">Quantity</th>
              <th scope="col" className={active === 'operational' ? styles.activeCol : undefined}>
                Operational{active === 'operational' ? ' · used here' : ''}
              </th>
              <th scope="col" className={active === 'validation' ? styles.activeCol : undefined}>
                Validation{active === 'validation' ? ' · used here' : ''}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Fit through</th>
              <td className={active === 'operational' ? styles.activeCol : undefined}>{formatUtc(operational.fit_through, true)}</td>
              <td className={active === 'validation' ? styles.activeCol : undefined}>{formatUtc(validation.fit_through, true)}</td>
            </tr>
            <tr>
              <th scope="row"><InlineMath tex="\theta_1" /></th>
              <Coefficient value={operational.coefficients.theta1} active={active === 'operational'} />
              <Coefficient value={validation.coefficients.theta1} active={active === 'validation'} />
            </tr>
            <tr>
              <th scope="row"><InlineMath tex="\Phi_1" /></th>
              <Coefficient value={operational.coefficients.Phi1} active={active === 'operational'} />
              <Coefficient value={validation.coefficients.Phi1} active={active === 'validation'} />
            </tr>
          </tbody>
        </table>
      </div>
    </>
  )
}

function Coefficient({ value, active }: { value: number; active: boolean }) {
  const full = formatCoefficient(value)
  return (
    <td className={active ? styles.activeCol : undefined}>
      <Hint content={`Stored value ${full}`}>
        <button type="button" className={styles.term} aria-label={`Stored value ${full}`}>
          {formatEstimate(value)}
        </button>
      </Hint>
    </td>
  )
}

function SymbolList() {
  const symbols: Array<{ tex: string; meaning: string }> = [
    { tex: 'y_t', meaning: 'Recorded generated tokens at minute t.' },
    { tex: String.raw`\hat{y}_{T+h\mid T}`, meaning: 'Point forecast for h minutes after the starting point T.' },
    { tex: 'B', meaning: 'Backshift operator. B y_t = y_{t-1}.' },
    { tex: String.raw`\Delta y_t`, meaning: 'First difference, y_t - y_{t-1}.' },
    { tex: 'e_t', meaning: 'Conditional innovation at minute t.' },
    { tex: String.raw`\theta_1`, meaning: 'Moving-average coefficient.' },
    { tex: String.raw`\Phi_1`, meaning: 'Seasonal autoregressive coefficient.' },
  ]
  return (
    <>
      <h3>Symbols</h3>
      <dl className={styles.symbols}>
        {symbols.map((item) => (
          <div key={item.tex}>
            <dt><InlineMath tex={item.tex} /></dt>
            <dd>{item.meaning}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
