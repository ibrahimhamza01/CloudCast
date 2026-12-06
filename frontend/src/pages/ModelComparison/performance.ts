import { fmt, scaleLabel } from '../../components/research/researchFormat.ts'
import type { ComparisonRow } from '../../types/api.ts'

export const HORIZONS = [1, 15, 30, 60] as const

export function modelLabel(row: Pick<ComparisonRow, 'display_name' | 'scale'>): string {
  if (row.scale === 'raw' || row.scale === 'log') return `${row.display_name} · ${scaleLabel(row.scale)}`
  return row.display_name
}

/** "1.29% lower RMSE than" or "20.90% higher RMSE than"; the denominator is the reference. */
export function relative(improvementPercent: number): string {
  return improvementPercent >= 0
    ? `${fmt(improvementPercent)}% lower RMSE than`
    : `${fmt(-improvementPercent)}% higher RMSE than`
}
