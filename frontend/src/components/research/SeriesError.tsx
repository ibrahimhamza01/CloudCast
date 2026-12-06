import { Button } from '../ui/Button.tsx'
import styles from './Research.module.css'

/** Inline failure for a figure whose surrounding page has already loaded. */
export function SeriesError({ onRetry, message = 'This figure could not be loaded.' }: { onRetry: () => void; message?: string }) {
  return (
    <div className={styles.pager} role="alert">
      <span className={styles.negative}>{message}</span>
      <Button variant="secondary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}
