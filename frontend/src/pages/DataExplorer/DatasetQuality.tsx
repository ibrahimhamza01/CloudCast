import type { DatasetResponse } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { formatSpan } from '../../utils/time.ts'
import styles from './DataExplorer.module.css'

export function DatasetQuality({ dataset }: { dataset: DatasetResponse }) {
  const quality = dataset.quality
  const cells = quality.observations * dataset.variables.length
  const minutesInRange = (Date.parse(dataset.range.end) - Date.parse(dataset.range.start)) / 60_000 + 1

  const rows = [
    {
      name: 'Missing values',
      result: `${formatCount(quality.missing_values)} of ${formatCount(cells)} values`,
      meaning: 'Every minute has a number for all ten variables. No values were filled in or estimated.',
    },
    {
      name: 'Duplicate timestamps',
      result: formatCount(quality.duplicate_timestamps),
      meaning: 'No minute appears twice.',
    },
    {
      name: 'Sampling',
      result: quality.uniform_one_minute && quality.chronological ? 'Every step is one minute, in order' : 'Irregular',
      meaning: 'Consecutive rows are exactly 60 seconds apart, with no gaps.',
    },
    {
      name: 'Observation count',
      result: `${formatCount(quality.observations)} of ${formatCount(minutesInRange)} minutes in the range`,
      meaning: `Covers ${formatSpan(dataset.range.start, dataset.range.end)}.`,
    },
    {
      name: 'Aggregate consistency',
      result: quality.aggregate_identities_hold ? 'All four sums hold in every minute' : 'At least one sum fails',
      meaning: 'The all-services and total-token columns equal the sums shown in the data dictionary.',
    },
    {
      name: 'Values',
      result: `${formatCount(quality.negative_values)} negative, ${formatCount(quality.nonfinite_values)} non-numeric`,
      meaning: 'Counts and token totals are finite and non-negative.',
    },
  ]
  if (quality.metadata_sha256_matches !== undefined) {
    rows.push({
      name: 'File checksum',
      result: quality.metadata_sha256_matches ? 'Matches the build record' : 'Differs from the build record',
      meaning: 'The processed file is byte-identical to the one the research pipeline recorded when it built the dataset.',
    })
  }

  return (
    <div>
      <p className={styles.noteFlush}>
        The service runs these checks on the processed file when it starts. If any check fails, it stops serving the data rather than showing partial results.
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="srOnly">Processed dataset checks</caption>
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Result</th>
              <th scope="col">What it means</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{row.result}</td>
                <td className={styles.wrap}>{row.meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.note}>
        A complete, internally consistent file is not the same as a representative one. The trace covers {formatCount(quality.observations / 1440)} days of two Azure services in May 2024. It may not reflect other periods, services, or providers, and it records arriving demand, not hardware load.
      </p>
    </div>
  )
}
