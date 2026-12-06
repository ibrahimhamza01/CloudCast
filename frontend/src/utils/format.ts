const tokenFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const rmseFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const percentFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
})
const shareFormat = new Intl.NumberFormat('en-US', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

export function formatTokens(value: number): string {
  return tokenFormat.format(Math.round(value))
}

export function formatCompact(value: number): string {
  const absolute = Math.abs(value)
  if (absolute < 10000) return formatTokens(value)
  const digits = absolute >= 100000 ? 0 : 1
  const compact = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  return `${compact.format(value / 1000)}k`
}

export function formatUnsignedPercent(value: number): string {
  return formatPercent(Math.abs(value)).replace(/^\+/, '')
}

export function formatRmse(value: number): string {
  return rmseFormat.format(value)
}

export function formatPercent(value: number): string {
  return `${percentFormat.format(value)}%`
}

export function formatShare(value: number): string {
  return shareFormat.format(value)
}

export function formatCount(value: number): string {
  return tokenFormat.format(value)
}

export function improvementTone(value: number): 'positive' | 'negative' | 'neutral' {
  if (value > 0) return 'positive'
  if (value < 0) return 'negative'
  return 'neutral'
}

export function improvementPhrase(value: number): string {
  if (value > 0) return 'lower RMSE'
  if (value < 0) return 'higher RMSE'
  return 'same RMSE'
}
