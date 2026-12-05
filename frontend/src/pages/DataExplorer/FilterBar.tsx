import { useState } from 'react'

import { Button } from '../../components/ui/Button.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import type { DatasetResponse, WorkloadVariable } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { formatSpan } from '../../utils/time.ts'
import { draftFromPeriod, periodOptions, validateRange, type Period, type RangeDraft } from './periods.ts'
import { MEASURES, SERVICES, variableFor, variableInfo, type Measure, type Service } from './variables.ts'
import styles from './DataExplorer.module.css'

type FilterBarProps = {
  dataset: DatasetResponse
  variable: WorkloadVariable
  onVariable: (variable: WorkloadVariable) => void
  period: Period
  onPeriod: (period: Period) => void
  observations: number | null
  showVariable: boolean
  showPeriod: boolean
  periodNote?: string
  onReset: () => void
}

export function FilterBar({
  dataset,
  variable,
  onVariable,
  period,
  onPeriod,
  observations,
  showVariable,
  showPeriod,
  periodNote,
  onReset,
}: FilterBarProps) {
  const info = variableInfo(variable)
  const options = periodOptions(dataset)
  const [editingCustom, setEditingCustom] = useState(false)
  const customOpen = editingCustom || period.id === 'custom'
  const selectValue = customOpen ? 'custom' : period.id
  const current = options.find((option) => option.id === period.id)
  const periodName =
    period.id === 'custom' ? 'Custom range' : current?.group === 'day' ? current.label.split(' · ')[0] : current?.label ?? 'Selected period'

  function choosePeriod(id: string) {
    if (id === 'custom') {
      setEditingCustom(true)
      return
    }
    const option = options.find((item) => item.id === id)
    if (!option) return
    setEditingCustom(false)
    onPeriod({ id: option.id, start: option.start, end: option.end })
  }

  return (
    <section className={styles.filters} aria-label="Data filters">
      <div className={styles.filterRow}>
        {showVariable ? <VariablePicker variable={variable} onVariable={onVariable} /> : null}
        {showPeriod ? (
          <label className={styles.field} htmlFor="explore-period">
            <span>Period</span>
            <select id="explore-period" value={selectValue} onChange={(event) => choosePeriod(event.target.value)}>
              <optgroup label="Dataset">
                {options.filter((option) => option.group === 'dataset').map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </optgroup>
              <optgroup label="Study partitions">
                {options.filter((option) => option.group === 'study').map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </optgroup>
              <optgroup label="Single day (UTC)">
                {options.filter((option) => option.group === 'day').map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </optgroup>
              <option value="custom">Custom UTC range</option>
            </select>
          </label>
        ) : null}
        <Button variant="ghost" onClick={() => { setEditingCustom(false); onReset() }}>
          Reset filters
        </Button>
      </div>
      {showPeriod && customOpen ? (
        <CustomRange
          key={`${period.start}|${period.end}`}
          dataset={dataset}
          period={period}
          onApply={(next) => {
            setEditingCustom(false)
            onPeriod(next)
          }}
        />
      ) : null}
      <p className={styles.effective} aria-live="polite">
        {showVariable ? (
          <>
            <span className={styles.effectiveStrong}>{info.label}</span>
            <code className={styles.identifier}>{info.id}</code>
            <span aria-hidden="true">·</span>
          </>
        ) : null}
        {showPeriod ? (
          <>
            <span className={styles.effectiveStrong}>{periodName}</span>
            <span>{formatSpan(period.start, period.end)}</span>
            <span aria-hidden="true">·</span>
            <span>{observations === null ? 'Counting observations' : `${formatCount(observations)} one-minute observations`}</span>
          </>
        ) : (
          <span>{periodNote}</span>
        )}
      </p>
    </section>
  )
}

function VariablePicker({ variable, onVariable }: { variable: WorkloadVariable; onVariable: (variable: WorkloadVariable) => void }) {
  const info = variableInfo(variable)
  const noteId = 'explore-variable-note'

  function select(service: Service, measure: Measure) {
    const next = variableFor(service, measure)
    if (next) onVariable(next)
  }

  return (
    <>
      <div className={styles.field}>
        <span>Service</span>
        <SegmentedControl
          label="Service"
          value={info.service}
          describedBy={noteId}
          options={SERVICES.map((service) => ({
            value: service.value,
            label: service.label,
            disabled: variableFor(service.value, info.measure) === null,
            title: variableFor(service.value, info.measure) === null ? 'Total tokens are recorded for all services combined only.' : undefined,
          }))}
          onChange={(value) => select(value as Service, info.measure)}
        />
      </div>
      <div className={styles.field}>
        <span>Measurement</span>
        <SegmentedControl
          label="Measurement"
          value={info.measure}
          describedBy={noteId}
          options={MEASURES.map((measure) => ({
            value: measure.value,
            label: measure.label,
            disabled: variableFor(info.service, measure.value) === null,
            title: variableFor(info.service, measure.value) === null ? 'Total tokens are recorded for all services combined only.' : undefined,
          }))}
          onChange={(value) => select(info.service, value as Measure)}
        />
      </div>
      <p id={noteId} className="srOnly">
        Total tokens are recorded for all services combined only, so they cannot be paired with a single service.
      </p>
    </>
  )
}

function CustomRange({ dataset, period, onApply }: { dataset: DatasetResponse; period: Period; onApply: (period: Period) => void }) {
  const [draft, setDraft] = useState<RangeDraft>(() => draftFromPeriod(period))
  const check = validateRange(draft, dataset)
  const problemId = 'explore-range-problem'
  const update = (patch: Partial<RangeDraft>) => setDraft((value) => ({ ...value, ...patch }))
  const unchanged = check.ok && check.period.start === period.start && check.period.end === period.end && period.id === 'custom'

  return (
    <div className={styles.customRange}>
      <div className={styles.filterRow}>
        <label className={styles.field} htmlFor="explore-start-date">
          <span>Start date (UTC)</span>
          <input id="explore-start-date" type="date" lang="en-GB" value={draft.startDate} min={dataset.range.start.slice(0, 10)} max={dataset.range.end.slice(0, 10)} onChange={(event) => update({ startDate: event.target.value })} aria-describedby={check.ok ? undefined : problemId} />
        </label>
        <label className={styles.field} htmlFor="explore-start-time">
          <span>Start time (UTC)</span>
          <input id="explore-start-time" className={styles.timeInput} type="time" lang="en-GB" step={60} value={draft.startTime} onChange={(event) => update({ startTime: event.target.value })} aria-describedby={check.ok ? undefined : problemId} />
        </label>
        <label className={styles.field} htmlFor="explore-end-date">
          <span>End date (UTC)</span>
          <input id="explore-end-date" type="date" lang="en-GB" value={draft.endDate} min={dataset.range.start.slice(0, 10)} max={dataset.range.end.slice(0, 10)} onChange={(event) => update({ endDate: event.target.value })} aria-describedby={check.ok ? undefined : problemId} />
        </label>
        <label className={styles.field} htmlFor="explore-end-time">
          <span>End time (UTC, inclusive)</span>
          <input id="explore-end-time" className={styles.timeInput} type="time" lang="en-GB" step={60} value={draft.endTime} onChange={(event) => update({ endTime: event.target.value })} aria-describedby={check.ok ? undefined : problemId} />
        </label>
        <Button variant="primary" disabled={!check.ok || unchanged} onClick={() => check.ok && onApply(check.period)}>
          Apply range
        </Button>
      </div>
      {check.ok ? null : (
        <p id={problemId} className={styles.problem} role="alert">
          {check.message} The current selection stays in place until the range is valid.
        </p>
      )}
    </div>
  )
}
