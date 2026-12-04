import { Link } from 'react-router-dom'

import { Hint } from '../../components/ui/Tooltip.tsx'
import type { ForecastStateResponse, OverviewResponse } from '../../types/api.ts'
import { formatRmse } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import styles from './Overview.module.css'

type ModelSummaryProps = {
  overview: OverviewResponse
  state: ForecastStateResponse | undefined
}

export function ModelSummary({ overview, state }: ModelSummaryProps) {
  const selection = overview.selection
  const performance = overview.test_performance
  const operational = state?.parameter_sets.operational
  const validation = state?.parameter_sets.validation

  return (
    <div className={styles.model}>
      <p className={styles.spec}>{state?.model ?? selection?.model ?? 'Specification unavailable'}</p>
      <dl>
        <div>
          <dt>Scale</dt>
          <dd>{state?.scale ?? selection?.scale ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Selection horizon</dt>
          <dd>{selection ? `${selection.selection_horizon} minutes, strict validation` : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Operational fit</dt>
          <dd>{operational ? formatUtc(operational.fit_through, true) : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Validation fit</dt>
          <dd>{validation ? formatUtc(validation.fit_through, true) : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Validation RMSE</dt>
          <dd>{selection ? formatRmse(selection.primary_validation_rmse) : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Test RMSE</dt>
          <dd>
            {performance?.primary_test_rmse == null
              ? 'Unavailable'
              : `${formatRmse(performance.primary_test_rmse)} at ${performance.primary_horizon} minutes`}
          </dd>
        </div>
        <div>
          <dt>Reference baseline</dt>
          <dd>{performance?.reference_baseline ?? selection?.validation_baseline ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Prediction intervals</dt>
          <dd>
            <Hint content="Parameter confidence intervals are a separate object and are not shown here.">
              <button type="button" className={styles.textButton}>
                {state
                  ? state.prediction_intervals_available
                    ? 'Available'
                    : 'Not produced'
                  : 'Unavailable'}
              </button>
            </Hint>
          </dd>
        </div>
      </dl>
      {selection ? <p className={styles.note}>{selection.criterion}</p> : null}
      {overview.limitations.length > 0 ? (
        <ul className={styles.limits}>
          {overview.limitations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
      <p className={styles.links}>
        <Link to="/forecast">Forecast Lab</Link>
        <Link to="/models">Model comparison</Link>
      </p>
    </div>
  )
}
