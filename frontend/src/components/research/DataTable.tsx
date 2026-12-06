import { ArrowDown, ArrowUp, ArrowUpDown, Download } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'

import { Button } from '../ui/Button.tsx'
import { downloadCsv } from '../../utils/csv.ts'
import { fmt, UNAVAILABLE } from './researchFormat.ts'
import styles from './Research.module.css'

type Value = number | string | boolean | null | undefined

export type Column<T> = {
  key: string
  label: string
  value: (row: T) => Value
  render?: (row: T) => ReactNode
  numeric?: boolean
  digits?: number
  rowHeader?: boolean
  wrap?: boolean
  sortable?: boolean
}

type Sort = { key: string; direction: 'ascending' | 'descending' }

type DataTableProps<T> = {
  label: string
  rows: T[]
  columns: Array<Column<T>>
  rowKey: (row: T, index: number) => string
  initialSort?: Sort
  pageSize?: number
  exportName?: string
  highlight?: (row: T) => boolean
  caption?: string
}

function isMissing(value: Value): boolean {
  return value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))
}

function compare(left: Value, right: Value, factor: number): number {
  if (isMissing(left) || isMissing(right)) return isMissing(left) === isMissing(right) ? 0 : isMissing(left) ? 1 : -1
  if (typeof left === 'number' && typeof right === 'number') return (left - right) * factor
  return String(left).localeCompare(String(right), 'en', { numeric: true }) * factor
}

function display<T>(column: Column<T>, row: T): ReactNode {
  if (column.render) return column.render(row)
  const value = column.value(row)
  if (isMissing(value)) {
    return <span className={styles.muted} title="Not published for this source">{UNAVAILABLE}</span>
  }
  if (typeof value === 'number') return fmt(value, column.digits ?? 2)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return value
}

/** Sortable table. Missing values always sort last and are shown as a dash. */
export function DataTable<T>({ label, rows, columns, rowKey, initialSort, pageSize, exportName, highlight, caption }: DataTableProps<T>) {
  const [sort, setSort] = useState<Sort | null>(initialSort ?? null)
  const [page, setPage] = useState(0)

  const sorted = useMemo(() => {
    if (!sort) return rows
    const column = columns.find((item) => item.key === sort.key)
    if (!column) return rows
    const factor = sort.direction === 'ascending' ? 1 : -1
    return [...rows].sort((a, b) => compare(column.value(a), column.value(b), factor))
  }, [columns, rows, sort])

  const pages = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1
  const current = Math.min(page, pages - 1)
  const visible = pageSize ? sorted.slice(current * pageSize, (current + 1) * pageSize) : sorted

  function toggle(key: string) {
    setPage(0)
    setSort((previous) =>
      previous?.key === key
        ? { key, direction: previous.direction === 'ascending' ? 'descending' : 'ascending' }
        : { key, direction: 'ascending' },
    )
  }

  function exportRows() {
    if (!exportName) return
    downloadCsv(
      exportName,
      columns.map((column) => column.key),
      sorted.map((row) =>
        columns.map((column) => {
          const value = column.value(row)
          if (value === undefined || value === null) return null
          if (typeof value === 'boolean') return value ? 'true' : 'false'
          return value
        }),
      ),
    )
  }

  return (
    <div>
      <div className={styles.tableWrap} role="region" aria-label={label} tabIndex={0}>
        <table className={columns.length <= 4 ? `${styles.table} ${styles.compactTable}` : styles.table}>
          {caption ? <caption>{caption}</caption> : null}
          <thead>
            <tr>
              {columns.map((column) => {
                const active = sort?.key === column.key
                const Icon = !active ? ArrowUpDown : sort.direction === 'ascending' ? ArrowUp : ArrowDown
                const className = column.numeric ? styles.num : undefined
                if (column.sortable === false) {
                  return (
                    <th key={column.key} scope="col" className={className}>
                      {column.label}
                    </th>
                  )
                }
                return (
                  <th key={column.key} scope="col" className={className} aria-sort={active ? sort.direction : 'none'}>
                    <button type="button" className={styles.sortButton} onClick={() => toggle(column.key)}>
                      <span>{column.label}</span>
                      <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={active ? undefined : styles.muted} />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => (
              <tr key={rowKey(row, index)} className={highlight?.(row) ? styles.highlight : undefined}>
                {columns.map((column) => {
                  const className = [column.numeric ? styles.num : '', column.wrap ? styles.wrap : ''].filter(Boolean).join(' ') || undefined
                  return column.rowHeader ? (
                    <th key={column.key} scope="row" className={className}>
                      {display(column, row)}
                    </th>
                  ) : (
                    <td key={column.key} className={className}>
                      {display(column, row)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pageSize || exportName ? (
        <div className={styles.pager}>
          {pageSize && sorted.length > pageSize ? (
            <>
              <span>
                Rows {current * pageSize + 1}–{Math.min(sorted.length, (current + 1) * pageSize)} of {sorted.length}
              </span>
              <Button variant="secondary" onClick={() => setPage(current - 1)} disabled={current === 0}>
                Previous
              </Button>
              <Button variant="secondary" onClick={() => setPage(current + 1)} disabled={current >= pages - 1}>
                Next
              </Button>
            </>
          ) : (
            <span>{sorted.length} rows</span>
          )}
          {exportName ? (
            <Button variant="ghost" onClick={exportRows}>
              <Download size={15} strokeWidth={1.75} aria-hidden="true" />
              Download CSV
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
