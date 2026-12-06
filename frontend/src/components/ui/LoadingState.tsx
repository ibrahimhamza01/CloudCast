import styles from './States.module.css'

type LoadingStateProps = {
  label?: string
}

export function LoadingState({ label = 'Loading' }: LoadingStateProps) {
  return (
    <div className={styles.loading} role="status">
      <span className="srOnly">{label}</span>
      <div className={styles.bar} />
      <div className={styles.block} />
      <div className={styles.blockShort} />
    </div>
  )
}
