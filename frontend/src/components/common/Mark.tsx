import styles from './Mark.module.css'

export function Mark() {
  return (
    <svg className={styles.mark} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 17.5h18" />
      <path d="M4 14.5 7.5 13 10 15.5 13 8.5 16 11.5 20 7" />
    </svg>
  )
}
