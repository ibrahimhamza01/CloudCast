import { useMemo, useState } from 'react'

import { DataTable, type Column } from '../../components/research/DataTable.tsx'
import { scaleLabel } from '../../components/research/researchFormat.ts'
import styles from '../../components/research/Research.module.css'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import type { ComparisonRow } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'

type RoleFilter = 'all' | 'candidates' | 'baseline' | 'comparator'

const ROLE_LABELS: Record<ComparisonRow['role'], string> = {
  selected: 'Selected',
  candidate: 'Candidate',
  baseline: 'Baseline',
  comparator: 'Comparator',
}

function matches(row: ComparisonRow, filter: RoleFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'candidates') return row.role === 'selected' || row.role === 'candidate'
  return row.role === filter
}

function detail(row: ComparisonRow): string | null {
  if (row.redundant && row.duplicate_of) return `Same values as ${row.duplicate_of}`
  const features = row.details.n_features
  if (typeof features === 'number') {
    const spec = typeof row.details.retained_specification === 'string' ? `, retained: ${row.details.retained_specification}` : ''
    return `${features} features${spec}`
  }
  return null
}

type ComparisonTableProps = {
  rows: ComparisonRow[]
  label: string
  caption: string
  exportName: string
  showPool?: boolean
}

/** Every saved row for one protocol and horizon, with role filters and duplicate rows hidden by default. */
export function ComparisonTable({ rows, label, caption, exportName, showPool = false }: ComparisonTableProps) {
  const [filter, setFilter] = useState<RoleFilter>('all')
  const [showDuplicates, setShowDuplicates] = useState(false)
  const duplicates = rows.filter((row) => row.redundant).length

  const visible = useMemo(
    () => rows.filter((row) => (showDuplicates || !row.redundant) && matches(row, filter)),
    [filter, rows, showDuplicates],
  )

  const filters = (
    [
      { value: 'all', label: 'All' },
      { value: 'candidates', label: 'Statistical models' },
      { value: 'baseline', label: 'Baselines' },
      { value: 'comparator', label: 'Comparators' },
    ] as Array<{ value: RoleFilter; label: string }>
  ).filter((option) => option.value === 'all' || rows.some((row) => matches(row, option.value)))

  const columns: Array<Column<ComparisonRow>> = [
    {
      key: 'model',
      label: 'Model',
      value: (row) => row.display_name,
      rowHeader: true,
      render: (row) => (
        <>
          {row.display_name}
          {row.selected ? <span className={`${styles.tag} ${styles.tagSelected}`}>Selected</span> : null}
          {showPool && row.selection_pool && !row.selected ? <span className={styles.tag}>Pool</span> : null}
        </>
      ),
    },
    { key: 'family', label: 'Family', value: (row) => row.family },
    { key: 'scale', label: 'Scale', value: (row) => scaleLabel(row.scale) },
    { key: 'role', label: 'Role', value: (row) => ROLE_LABELS[row.role] },
    { key: 'rmse', label: 'RMSE', value: (row) => row.metrics.RMSE, numeric: true, digits: 2 },
    { key: 'mae', label: 'MAE', value: (row) => row.metrics.MAE, numeric: true, digits: 2 },
    { key: 'smape', label: 'sMAPE (%)', value: (row) => row.metrics.sMAPE, numeric: true, digits: 3 },
    { key: 'bias', label: 'Bias', value: (row) => row.metrics.Bias, numeric: true, digits: 2 },
    { key: 'n', label: 'n', value: (row) => row.n, numeric: true, render: (row) => (row.n === null ? '—' : formatCount(row.n)) },
    { key: 'detail', label: 'Notes', value: detail, wrap: true, sortable: false },
    { key: 'source', label: 'Saved in', value: (row) => row.source, sortable: false },
  ]

  return (
    <div className={styles.section}>
      <div className={styles.controls}>
        <div className={styles.field}>
          <span>Show</span>
          <SegmentedControl label="Model roles shown" value={filter} options={filters} onChange={(value) => setFilter(value as RoleFilter)} />
        </div>
        {duplicates ? (
          <label className={styles.check}>
            <input type="checkbox" checked={showDuplicates} onChange={(event) => setShowDuplicates(event.target.checked)} />
            Include {duplicates} duplicate rows from other saved files
          </label>
        ) : null}
      </div>
      <DataTable
        label={label}
        caption={caption}
        rows={visible}
        columns={columns}
        rowKey={(row, index) => `${row.source}|${row.model}|${row.scale}|${index}`}
        initialSort={{ key: 'rmse', direction: 'ascending' }}
        pageSize={20}
        highlight={(row) => row.selected && !row.redundant}
        exportName={exportName}
      />
    </div>
  )
}
