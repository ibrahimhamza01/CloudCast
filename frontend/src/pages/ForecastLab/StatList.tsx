import { Hint } from '../../components/ui/Tooltip.tsx'
import styles from './ForecastLab.module.css'

export type StatItem = {
  label: string
  value: string
  hint?: string
}

export function StatList({ items }: { items: StatItem[] }) {
  return (
    <dl className={styles.statGrid}>
      {items.map((item) => (
        <div key={item.label}>
          <dt>
            {item.hint ? (
              <Hint content={item.hint}>
                <button type="button" className={styles.term}>
                  {item.label}
                </button>
              </Hint>
            ) : (
              item.label
            )}
          </dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
