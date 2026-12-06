import type { Cell, TableRecord } from '../../types/research.ts'

const SYMBOLS: Record<string, string> = {
  phi1: 'φ₁',
  theta1: 'θ₁',
  Phi1: 'Φ₁',
  Theta1: 'Θ₁',
}

/** Greek-letter label for an ARIMA coefficient; Box–Jenkins names pass through. */
export function parameterLabel(name: string): string {
  return SYMBOLS[name] ?? name
}

export function num(row: TableRecord, key: string): number | null {
  const value: Cell | undefined = row[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function text(row: TableRecord, key: string): string {
  const value = row[key]
  return value === null || value === undefined ? '' : String(value)
}

export function flag(row: TableRecord, key: string): boolean | null {
  const value = row[key]
  return typeof value === 'boolean' ? value : null
}

export function modelKey(scale: string, model: string): string {
  return `${scale}|${model}`
}

export function sentenceCase(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ') : value
}
