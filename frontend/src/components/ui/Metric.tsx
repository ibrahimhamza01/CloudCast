import { Hint } from './Tooltip.tsx'
import styles from './Metric.module.css'

type MetricProps = {
  label: string
  value: string
  exact?: string
  unit?: string
  detail?: string
  tone?: 'positive' | 'negative' | 'neutral'
}

export function Metric({ label, value, exact, unit, detail, tone = 'neutral' }: MetricProps) {
  const className = [styles.value, styles[tone]].join(' ')
  return (
    <article className={styles.metric}>
      <h2>{label}</h2>
      {exact ? (
        <Hint content={exact}>
          <button type="button" className={[className, styles.exact].join(' ')} aria-label={exact}>
            {value}
          </button>
        </Hint>
      ) : (
        <p className={className}>{value}</p>
      )}
      {unit ? <p className={styles.unit}>{unit}</p> : null}
      {detail ? <p className={styles.detail}>{detail}</p> : null}
    </article>
  )
}
