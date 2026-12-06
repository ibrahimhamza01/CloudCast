import type { CSSProperties } from 'react'

import type { Gpac } from '../../types/research.ts'
import styles from './Research.module.css'

type GpacTableProps = {
  gpac: Gpac
  caption: string
  status?: string[][]
  digits?: number
}

function cellStyle(value: number): CSSProperties {
  // Color saturates at |value| = 1 so a single large cell does not wash out the rest.
  const strength = Math.round(Math.min(1, Math.abs(value)) * 100)
  return {
    '--heat': `${strength}%`,
    '--heat-color': value < 0 ? 'var(--scale-negative)' : 'var(--scale-high)',
    color: Math.abs(value) > 0.6 ? 'var(--scale-ink-strong)' : 'var(--text)',
  } as CSSProperties
}

/** GPAC as a table. Rows j are MA orders, columns k are AR orders; empty cells were not computed. */
export function GpacTable({ gpac, caption, status, digits = 3 }: GpacTableProps) {
  return (
    <div>
      <div className={styles.heatScroll} role="region" aria-label={`${caption}, scrollable`} tabIndex={0}>
        <table className={styles.matrix}>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">j \ k</th>
              {gpac.columns.map((k) => (
                <th key={k} scope="col">
                  k = {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {gpac.rows.map((j, rowIndex) => (
              <tr key={j}>
                <th scope="row">j = {j}</th>
                {gpac.columns.map((k, columnIndex) => {
                  const value = gpac.values[rowIndex]?.[columnIndex] ?? null
                  const state = status?.[rowIndex]?.[columnIndex]
                  if (value === null || (state && state !== 'ok')) {
                    return (
                      <td key={k} className={styles.matrixEmpty} title={`j = ${j}, k = ${k}: not computed (unstable denominator)`}>
                        NA
                      </td>
                    )
                  }
                  return (
                    <td key={k} className={styles.matrixCell} style={cellStyle(value)} title={`j = ${j}, k = ${k}: ${value}`}>
                      {value.toFixed(digits)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.scaleLegend}>
        <span>−1 or less</span>
        <i className={styles.divergingBar} aria-hidden="true" />
        <span>+1 or more</span>
        <span>Color saturates at magnitude 1. NA marks a cell that was not computed.</span>
      </div>
    </div>
  )
}
