import type { Period } from './periods.ts'

const valueFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const fixedFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const correlationFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const preciseCorrelation = new Intl.NumberFormat('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

export function formatValue(value: number): string {
  return valueFormat.format(value)
}

export function formatFixed(value: number): string {
  return fixedFormat.format(value)
}

export function formatCompactValue(value: number): string {
  const absolute = Math.abs(value)
  if (absolute >= 1e9) return `${(value / 1e9).toFixed(absolute >= 1e10 ? 1 : 2)}B`
  if (absolute >= 1e6) return `${(value / 1e6).toFixed(absolute >= 1e7 ? 1 : 2)}M`
  if (absolute >= 1e4) return `${Math.round(value / 1e3)}k`
  if (absolute >= 1e3) return `${(value / 1e3).toFixed(1)}k`
  return valueFormat.format(Math.round(value * 10) / 10)
}

export function formatCorrelation(value: number, precise = false): string {
  return (precise ? preciseCorrelation : correlationFormat).format(value).replace('-', '−')
}

function slug(iso: string): string {
  return `${iso.slice(0, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}Z`
}

export function periodFileName(subject: string, period: Period): string {
  return `cloudcast-${subject}-${slug(period.start)}-to-${slug(period.end)}.csv`
}
