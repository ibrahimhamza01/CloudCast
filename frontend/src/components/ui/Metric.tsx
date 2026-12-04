import styles from './Metric.module.css'

type MetricProps = {
  label: string
  value: string
  unit?: string
  detail?: string
  tone?: 'positive' | 'negative' | 'neutral'
}

export function Metric({ label, value, unit, detail, tone = 'neutral' }: MetricProps) {
  return (
    <article className={styles.metric}>
      <h2>{label}</h2>
      <p className={[styles.value, styles[tone]].join(' ')}>{value}</p>
      {unit ? <p className={styles.unit}>{unit}</p> : null}
      {detail ? <p className={styles.detail}>{detail}</p> : null}
    </article>
  )
}
