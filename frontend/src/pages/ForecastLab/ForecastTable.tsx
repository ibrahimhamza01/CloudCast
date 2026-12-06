import { useState } from 'react'

import { Button } from '../../components/ui/Button.tsx'
import type { ForecastPoint } from '../../types/api.ts'
import { downloadCsv } from '../../utils/csv.ts'
import { formatUtc } from '../../utils/time.ts'
import { forecastRows, formatCount, formatDemand, formatSignedMetric } from './forecastLogic.ts'
import styles from './ForecastLab.module.css'

const PAGE_SIZE = 20

const HEADERS = ['forecast_lead_minutes', 'target_timestamp_utc', 'predicted_demand', 'recorded_demand', 'forecast_error']

type ForecastTableProps = {
  points: ForecastPoint[]
  fileName: string
  revealOutcomes: boolean
}

export function ForecastTable({ points, fileName, revealOutcomes }: ForecastTableProps) {
  const [page, setPage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(points.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const start = safePage * PAGE_SIZE
  const visible = points.slice(start, start + PAGE_SIZE)
  const from = points.length === 0 ? 0 : start + 1
  const to = start + visible.length

  return (
    <div>
      <p className={styles.note}>
        {revealOutcomes
          ? 'Error is recorded demand minus predicted demand. Minutes without a recorded outcome are marked unavailable and left empty in the export.'
          : 'Recorded outcomes are hidden in this table. Export with recorded outcomes writes the stored values. Minutes the trace never recorded stay empty.'}
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="srOnly">Predicted demand, recorded demand, and forecast error by lead</caption>
          <thead>
            <tr>
              <th scope="col">Lead</th>
              <th scope="col">Target (UTC)</th>
              <th scope="col" className={styles.num}>Predicted demand</th>
              <th scope="col" className={styles.num}>Recorded demand</th>
              <th scope="col" className={styles.num}>Error</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((point) => (
              <tr key={`${point.lead}-${point.target}`}>
                <td>{point.lead} min</td>
                <td>{formatUtc(point.target, true)}</td>
                <td className={styles.num} title={String(point.prediction)}>{formatDemand(point.prediction)}</td>
                <td className={styles.num} title={outcomeTitle(revealOutcomes, point.actual)}>
                  {outcomeCell(revealOutcomes, point.actual, point.actual === null ? null : formatDemand(point.actual))}
                </td>
                <td className={styles.num} title={outcomeTitle(revealOutcomes, point.error)}>
                  {outcomeCell(revealOutcomes, point.error, point.error === null ? null : formatSignedMetric(point.error))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.pager}>
        <span>
          {formatCount(from)}–{formatCount(to)} of {formatCount(points.length)}
        </span>
        {pageCount > 1 ? (
          <>
            <Button onClick={() => setPage(Math.max(0, safePage - 1))} disabled={safePage === 0}>
              Previous
            </Button>
            <Button onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))} disabled={safePage >= pageCount - 1}>
              Next
            </Button>
          </>
        ) : null}
        <Button
          variant="ghost"
          onClick={() => downloadCsv(fileName, HEADERS, forecastRows(points, revealOutcomes))}
          disabled={points.length === 0}
        >
          {revealOutcomes ? 'Export CSV' : 'Export predicted path'}
        </Button>
        <Button
          variant="ghost"
          onClick={() => downloadCsv(fileName.replace(/\.csv$/, '-with-outcomes.csv'), HEADERS, forecastRows(points, true))}
          disabled={points.length === 0}
        >
          Export with recorded outcomes
        </Button>
      </div>
    </div>
  )
}

function outcomeTitle(reveal: boolean, value: number | null): string {
  if (value === null) return 'Unavailable'
  return reveal ? String(value) : 'Hidden'
}

function outcomeCell(reveal: boolean, value: number | null, formatted: string | null) {
  if (value === null || formatted === null) return <span className={styles.unavailable}>Unavailable</span>
  if (!reveal) return <span className={styles.unavailable}>Hidden</span>
  return formatted
}
