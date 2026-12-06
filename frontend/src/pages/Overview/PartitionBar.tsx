import type { DatasetPartitions } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import styles from './Overview.module.css'

type PartitionBarProps = {
  partitions: DatasetPartitions
  total: number
}

export function PartitionBar({ partitions, total }: PartitionBarProps) {
  const design = partitions.estimation_validation_test
  const segments = [
    { key: 'estimation', label: 'Estimation', window: design.initial_estimation },
    { key: 'validation', label: 'Validation', window: design.validation },
    { key: 'test', label: 'Testing', window: design.test },
  ]
  const refit = design.final_training_refit

  return (
    <div>
      <div className={styles.partition} aria-hidden="true">
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={styles[segment.key]}
            style={{ width: `${(segment.window.observations / total) * 100}%` }}
          />
        ))}
      </div>
      <dl className={styles.partitionList}>
        {segments.map((segment) => (
          <div key={segment.key}>
            <dt>{segment.label}</dt>
            <dd>
              {formatCount(segment.window.observations)} minutes
              <span>
                {formatUtc(segment.window.start, true)} – {formatUtc(segment.window.end, true)}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.note}>
        The operational refit uses estimation and validation together: {formatCount(refit.observations)} minutes
        through {formatUtc(refit.end, true)}. {refit.role}.
      </p>
    </div>
  )
}
