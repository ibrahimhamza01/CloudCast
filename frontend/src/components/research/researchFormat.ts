import type { KpssRelation } from '../../types/research.ts'

export const UNAVAILABLE = '—'

const formats = new Map<string, Intl.NumberFormat>()

function numberFormat(digits: number, signed: boolean): Intl.NumberFormat {
  const key = `${digits}|${signed}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      signDisplay: signed ? 'exceptZero' : 'auto',
    })
    formats.set(key, format)
  }
  return format
}

/** Fixed decimals with thousands separators. */
export function fmt(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNAVAILABLE
  return numberFormat(digits, false).format(value)
}

export function fmtSigned(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNAVAILABLE
  return numberFormat(digits, true).format(value)
}

/** Significant figures, switching to scientific notation for very small or large magnitudes. */
export function fmtSig(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNAVAILABLE
  if (value === 0) return '0'
  const magnitude = Math.abs(value)
  if (magnitude < 1e-3 || magnitude >= 1e7) return value.toExponential(digits - 1)
  return Number(value.toPrecision(digits)).toLocaleString('en-US', { maximumFractionDigits: 12 })
}

/** A p-value as published. KPSS values at the edge of the lookup table are bounds. */
export function fmtP(value: number | null | undefined, relation: KpssRelation = 'interpolated'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNAVAILABLE
  if (relation === 'at_most') return `≤ ${value.toFixed(2)}`
  if (relation === 'at_least') return `≥ ${value.toFixed(2)}`
  if (value < 1e-4) return value.toExponential(2)
  return value.toFixed(4)
}

/** A p-value for prose, without false precision. */
export function phraseP(value: number | null | undefined, relation: KpssRelation = 'interpolated'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'p unavailable'
  if (relation === 'at_most') return `p ≤ ${value.toFixed(2)}`
  if (relation === 'at_least') return `p ≥ ${value.toFixed(2)}`
  if (value < 0.001) return 'p < 0.001'
  return `p = ${value.toFixed(3)}`
}

export function scaleLabel(scale: string): string {
  if (scale === 'raw') return 'Raw'
  if (scale === 'log') return 'Log'
  if (scale === 'baseline') return 'Baseline'
  return scale
}

export function horizonLabel(minutes: number): string {
  return minutes === 1 ? '1 minute' : `${minutes.toLocaleString('en-US')} minutes`
}
