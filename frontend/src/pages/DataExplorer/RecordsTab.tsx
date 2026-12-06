import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button } from '../../components/ui/Button.tsx'
import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { datasetLicenseUrl, datasetUrl } from '../../projectLinks.ts'
import type { WorkloadRecord, WorkloadVariable } from '../../types/api.ts'
import { downloadCsv } from '../../utils/csv.ts'
import { formatCount } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import { sortRecords, type SortDirection, type SortKey } from './aggregate.ts'
import { formatValue, periodFileName } from './explorerFormat.ts'
import type { Period } from './periods.ts'
import { DEFAULT_COLUMNS, GROUPED_VARIABLES, SERVICES, variableInfo } from './variables.ts'
import styles from './DataExplorer.module.css'

export type ValueFilter = { variable: WorkloadVariable; operator: 'gte' | 'lte'; value: number }
export type RecordSort = { key: SortKey; direction: SortDirection }

const PAGE_SIZES = [25, 50, 100, 250]

type RecordsTabProps = {
  records: WorkloadRecord[]
  period: Period
  columns: WorkloadVariable[]
  onColumns: (columns: WorkloadVariable[]) => void
  sort: RecordSort
  onSort: (sort: RecordSort) => void
  filter: ValueFilter | null
  onFilter: (filter: ValueFilter | null) => void
  pageSize: number
  onPageSize: (size: number) => void
}

export function RecordsTab({ records, period, columns, onColumns, sort, onSort, filter, onFilter, pageSize, onPageSize }: RecordsTabProps) {
  const [page, setPage] = useState(0)
  const ordered = GROUPED_VARIABLES.filter((item) => columns.includes(item.id))
  const matching = useMemo(() => {
    const kept = filter
      ? records.filter((row) => (filter.operator === 'gte' ? row[filter.variable] >= filter.value : row[filter.variable] <= filter.value))
      : records
    return sortRecords(kept, sort.key, sort.direction)
  }, [filter, records, sort.direction, sort.key])

  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const start = safePage * pageSize
  const visible = matching.slice(start, start + pageSize)

  function sortBy(key: SortKey) {
    setPage(0)
    if (sort.key === key) onSort({ key, direction: sort.direction === 'ascending' ? 'descending' : 'ascending' })
    else onSort({ key, direction: key === 'minute' ? 'ascending' : 'descending' })
  }

  function exportCsv() {
    const subject = filter ? 'observations-filtered' : 'observations'
    downloadCsv(
      periodFileName(subject, period),
      ['minute_utc', ...ordered.map((item) => item.id)],
      matching.map((row) => [row.minute, ...ordered.map((item) => row[item.id])]),
    )
  }

  return (
    <div>
      <div className={styles.filterRow}>
        <ValueFilterControls
          key={filter ? `${filter.variable}|${filter.operator}|${filter.value}` : 'none'}
          filter={filter}
          onFilter={(next) => {
            setPage(0)
            onFilter(next)
          }}
        />
        <label className={styles.field} htmlFor="records-page-size">
          <span>Rows per page</span>
          <select
            id="records-page-size"
            value={pageSize}
            onChange={(event) => {
              setPage(0)
              onPageSize(Number(event.target.value))
            }}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>
        <Button onClick={exportCsv} disabled={matching.length === 0}>
          Export {formatCount(matching.length)} rows as CSV
        </Button>
      </div>

      <DisclosureGroup>
        <Disclosure title={`Columns shown (${ordered.length} of ${GROUPED_VARIABLES.length})`}>
          <ColumnPicker columns={columns} onColumns={onColumns} />
        </Disclosure>
      </DisclosureGroup>

      <p className={styles.effective} aria-live="polite">
        <span className={styles.effectiveStrong}>{formatCount(matching.length)} matching observations</span>
        {filter ? <span>of {formatCount(records.length)} in the period</span> : null}
        <span aria-hidden="true">·</span>
        <span>
          Sorted by {sort.key === 'minute' ? 'timestamp' : variableInfo(sort.key).label.toLowerCase()}, {sort.direction}
        </span>
      </p>

      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Observation table, scrollable">
        <table className={styles.table}>
          <caption className="srOnly">
            One-minute workload observations. Column headers sort the table.
          </caption>
          <thead>
            <tr>
              <SortHeader label="Timestamp (UTC)" identifier="minute" active={sort.key === 'minute'} direction={sort.direction} onSort={() => sortBy('minute')} />
              {ordered.map((item) => (
                <SortHeader
                  key={item.id}
                  label={item.label}
                  identifier={item.id}
                  numeric
                  active={sort.key === item.id}
                  direction={sort.direction}
                  onSort={() => sortBy(item.id)}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.minute}>
                <td>{formatUtc(row.minute, true)}</td>
                {ordered.map((item) => (
                  <td key={item.id} className={styles.num}>{formatValue(row[item.id])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {visible.length === 0 ? <p className={styles.notice}>No observations match these filters.</p> : null}
      </div>

      <div className={styles.pager}>
        <span>
          Rows {formatCount(matching.length === 0 ? 0 : start + 1)}–{formatCount(start + visible.length)} of {formatCount(matching.length)}
        </span>
        <Button onClick={() => setPage(0)} disabled={safePage === 0}>First</Button>
        <Button onClick={() => setPage(Math.max(0, safePage - 1))} disabled={safePage === 0}>Previous</Button>
        <span>Page {formatCount(safePage + 1)} of {formatCount(pageCount)}</span>
        <Button onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))} disabled={safePage >= pageCount - 1}>Next</Button>
        <Button onClick={() => setPage(pageCount - 1)} disabled={safePage >= pageCount - 1}>Last</Button>
      </div>
      <p className={styles.note}>
        The CSV includes every matching row, with the selected columns and current sort order. Timestamps are UTC arrival-minute starts. Credit the <a className={styles.sourceLink} href={datasetUrl}>Microsoft Azure trace</a> under <a className={styles.sourceLink} href={datasetLicenseUrl}>CC BY 4.0</a> when sharing these one-minute aggregates.
      </p>
    </div>
  )
}

function SortHeader({
  label,
  identifier,
  numeric = false,
  active,
  direction,
  onSort,
}: {
  label: string
  identifier: string
  numeric?: boolean
  active: boolean
  direction: SortDirection
  onSort: () => void
}) {
  const Icon = !active ? ArrowUpDown : direction === 'ascending' ? ArrowUp : ArrowDown
  return (
    <th scope="col" aria-sort={active ? direction : 'none'} className={numeric ? styles.num : undefined}>
      <button type="button" className={styles.sortButton} onClick={onSort}>
        <span>
          {label}
          <code className={styles.columnId}>{identifier}</code>
        </span>
        <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={active ? undefined : styles.muted} />
      </button>
    </th>
  )
}

function ColumnPicker({ columns, onColumns }: { columns: WorkloadVariable[]; onColumns: (columns: WorkloadVariable[]) => void }) {
  return (
    <div className={styles.columnGroups}>
      {SERVICES.map((service) => (
        <fieldset key={service.value} className={styles.choices}>
          <legend>{service.label}</legend>
          {GROUPED_VARIABLES.filter((item) => item.service === service.value).map((item) => {
            const checked = columns.includes(item.id)
            const last = checked && columns.length === 1
            return (
              <label key={item.id} title={last ? 'At least one variable column is required.' : undefined}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={last}
                  onChange={() => onColumns(checked ? columns.filter((name) => name !== item.id) : [...columns, item.id])}
                />
                <span>
                  {item.label}
                  <code className={styles.columnId}>{item.id}</code>
                </span>
              </label>
            )
          })}
        </fieldset>
      ))}
      <div className={styles.actions}>
        <Button variant="ghost" onClick={() => onColumns(GROUPED_VARIABLES.map((item) => item.id))}>Show all ten</Button>
        <Button variant="ghost" onClick={() => onColumns(DEFAULT_COLUMNS)}>Default columns</Button>
      </div>
    </div>
  )
}

function ValueFilterControls({ filter, onFilter }: { filter: ValueFilter | null; onFilter: (filter: ValueFilter | null) => void }) {
  const [variable, setVariable] = useState<WorkloadVariable>(filter?.variable ?? 'total_generated_tokens')
  const [operator, setOperator] = useState<ValueFilter['operator']>(filter?.operator ?? 'gte')
  const [text, setText] = useState(filter ? String(filter.value) : '')
  const trimmed = text.trim()
  const parsed = trimmed === '' ? null : Number(trimmed.replaceAll(',', ''))
  const invalid = trimmed !== '' && (parsed === null || !Number.isFinite(parsed))
  const problemId = 'records-filter-problem'

  return (
    <>
      <label className={styles.field} htmlFor="records-filter-variable">
        <span>Filter rows where</span>
        <select id="records-filter-variable" value={variable} onChange={(event) => setVariable(event.target.value as WorkloadVariable)}>
          {GROUPED_VARIABLES.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
      </label>
      <label className={styles.field} htmlFor="records-filter-operator">
        <span>Condition</span>
        <select id="records-filter-operator" value={operator} onChange={(event) => setOperator(event.target.value as ValueFilter['operator'])}>
          <option value="gte">is at least</option>
          <option value="lte">is at most</option>
        </select>
      </label>
      <label className={styles.field} htmlFor="records-filter-value">
        <span>Value</span>
        <input
          id="records-filter-value"
          className={styles.numberInput}
          inputMode="decimal"
          value={text}
          placeholder="e.g. 400000"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? problemId : undefined}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className={styles.actions}>
        <Button
          variant="primary"
          disabled={parsed === null || invalid}
          onClick={() => parsed !== null && !invalid && onFilter({ variable, operator, value: parsed })}
        >
          Apply filter
        </Button>
        <Button onClick={() => onFilter(null)} disabled={!filter}>Clear</Button>
      </div>
      {invalid ? (
        <p id={problemId} className={styles.problem} role="alert">Enter a number, for example 400000.</p>
      ) : null}
    </>
  )
}
