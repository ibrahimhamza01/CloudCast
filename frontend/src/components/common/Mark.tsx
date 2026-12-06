import styles from './Mark.module.css'

export function Mark() {
  return (
    <svg className={styles.mark} viewBox="0 0 24 24" aria-hidden="true">
      <path className={styles.origin} d="M13 4.75v14.5" />
      <path className={styles.history} d="M3.25 16.2 6.4 13.2 8.7 14.9 11.6 8.7 13 10.35" />
      <path className={styles.forecast} d="M13 10.35 16.15 8.7 18.35 9.85 20.9 7.35" />
    </svg>
  )
}
