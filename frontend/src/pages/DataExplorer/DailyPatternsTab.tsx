import { useMemo, type CSSProperties } from 'react'

import { InteractiveChart } from '../../components/charts/InteractiveChart.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { downloadCsv } from '../../utils/csv.ts'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { DatasetResponse, WorkloadRecord, WorkloadVariable } from '../../types/api.ts'
import { formatCount, formatShare } from '../../utils/format.ts'
import { clockLabel, dayProfile, hourlyGrid, readGrid, type HourCell, type HourGrid } from './aggregate.ts'
import { formatCompactValue, formatFixed, formatValue } from './explorerFormat.ts'
import { recordedDays, type DayInfo } from './periods.ts'
import { MEASURES, variableInfo } from './variables.ts'
import styles from './DataExplorer.module.css'

export type HeatAggregation = 'mean' | 'total'

type DailyPatternsTabProps = {
  dataset: DatasetResponse
  records: WorkloadRecord[]
  variable: WorkloadVariable
  hiddenDays: number[]
  onHiddenDays: (days: number[]) => void
  resolution: number
  onResolution: (minutes: number) => void
  aggregation: HeatAggregation
  onAggregation: (value: HeatAggregation) => void
}

const RESOLUTIONS = [
  { value: '1', label: 'Each minute' },
  { value: '15', label: '15-minute means' },
  { value: '60', label: 'Hourly means' },
]

const DASHES: Array<{ plot: string; svg?: string }> = [
  { plot: 'solid' },
  { plot: 'solid' },
  { plot: 'solid' },
  { plot: 'dash', svg: '6 3' },
  { plot: 'dot', svg: '2 2.5' },
]

const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })

function dayName(day: DayInfo): string {
  return weekday.format(new Date(day.start))
}

export function DailyPatternsTab({
  dataset,
  records,
  variable,
  hiddenDays,
  onHiddenDays,
  resolution,
  onResolution,
  aggregation,
  onAggregation,
}: DailyPatternsTabProps) {
  const palette = useChartTheme()
  const info = variableInfo(variable)
  const unit = MEASURES.find((item) => item.value === info.measure)!.unit
  const days = useMemo(() => recordedDays(dataset), [dataset])
  const dayColors = [palette.series[0], palette.series[3], palette.series[4], palette.series[1], palette.observed]
  const styleFor = (day: DayInfo) => ({
    color: dayColors[(day.index - 1) % dayColors.length],
    dash: DASHES[(day.index - 1) % DASHES.length],
  })
  const visible = days.filter((day) => !hiddenDays.includes(day.index))

  const profiles = useMemo(
    () => days.map((day) => ({ day, points: dayProfile(records, day, variable, resolution) })),
    [days, records, resolution, variable],
  )

  const data = profiles
    .filter((profile) => !hiddenDays.includes(profile.day.index))
    .map(({ day, points }) => {
      const look = styleFor(day)
      return {
        type: 'scatter',
        mode: 'lines',
        name: dayName(day),
        x: points.map((point) => `2000-01-01 ${clockLabel(point.minuteOfDay)}`),
        y: points.map((point) => point.value),
        customdata: points.map((point) =>
          resolution === 1
            ? `${dayName(day)}, ${clockLabel(point.minuteOfDay)} UTC`
            : `${dayName(day)}, ${clockLabel(point.minuteOfDay)}–${clockLabel(point.minuteOfDay + point.count - 1)} UTC, mean of ${point.count} minutes`,
        ),
        hovertemplate: `%{customdata}<br>%{y:,.${resolution === 1 ? 0 : 1}f} ${unit}<extra></extra>`,
        line: { color: look.color, width: resolution === 1 ? 1 : 1.6, dash: look.dash.plot },
      }
    })

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    return {
      ...base,
      showlegend: false,
      margin: { l: 72, r: 12, t: 12, b: 48 },
      xaxis: {
        ...base.xaxis,
        type: 'date',
        title: { text: 'Time of day (UTC)', font: base.font },
        tickformat: '%H:%M',
        dtick: 3 * 60 * 60 * 1000,
        range: ['2000-01-01 00:00', '2000-01-01 23:59'],
        showgrid: true,
        gridcolor: palette.grid,
      },
      yaxis: { ...base.yaxis, title: { text: unit.charAt(0).toUpperCase() + unit.slice(1), font: base.font }, tickformat: ',.0f' },
    }
  }, [palette, unit])

  const exportRows = () =>
    profiles
      .filter((profile) => !hiddenDays.includes(profile.day.index))
      .flatMap(({ day, points }) => points.map((point) => [day.date, clockLabel(point.minuteOfDay), point.count, point.value]))

  const grid = useMemo(() => hourlyGrid(records, days, variable), [days, records, variable])

  function toggleDay(index: number) {
    if (hiddenDays.includes(index)) onHiddenDays(hiddenDays.filter((item) => item !== index))
    else onHiddenDays([...hiddenDays, index])
  }

  return (
    <div className={styles.sections}>
      <section aria-labelledby="profiles-title">
        <div className={styles.sectionHead}>
          <h2 id="profiles-title">Daily workload profiles</h2>
          <p>
            Each recorded day drawn against the same UTC clock, so the same time of day lines up across days.
          </p>
        </div>
        <div className={styles.filterRow}>
          <fieldset className={styles.dayPicker}>
            <legend>Days shown</legend>
            {days.map((day) => {
              const look = styleFor(day)
              return (
                <label key={day.index} className={styles.dayOption}>
                  <input type="checkbox" checked={!hiddenDays.includes(day.index)} onChange={() => toggleDay(day.index)} />
                  <svg width="22" height="8" aria-hidden="true">
                    <line x1="1" y1="4" x2="21" y2="4" stroke={look.color} strokeWidth="2" strokeDasharray={look.dash.svg} />
                  </svg>
                  <span>{dayName(day)}</span>
                  <span className={styles.muted}>Day {day.index}</span>
                </label>
              )
            })}
          </fieldset>
          <div className={styles.field}>
            <span>Values</span>
            <SegmentedControl label="Profile resolution" value={String(resolution)} options={RESOLUTIONS} onChange={(value) => onResolution(Number(value))} />
          </div>
        </div>
        <div className={styles.figure}>
          <InteractiveChart
            data={visible.length > 0 ? data : []}
            layout={layout}
            viewKey={`${variable}|${resolution}|${hiddenDays.join(',')}|${palette.canvas}`}
            exportCsv={{
              fileName: `cloudcast-daily-profile-${variable}-${resolution === 1 ? 'minute' : `${resolution}min-mean`}.csv`,
              headers: ['date_utc', 'time_of_day_utc', 'minutes_in_value', resolution === 1 ? variable : `${variable}_mean`],
              rows: exportRows,
              available: visible.length > 0,
            }}
            height={420}
            emptyLabel="Select at least one day to draw a profile."
          />
          <p className={styles.caption}>
            {resolution === 1
              ? `Minute-level observations, ${unit}. Each line has up to 1,440 points.`
              : `Each point is the mean of the ${resolution} one-minute observations starting at that time, in ${unit}. These are aggregated values, not individual minutes.`}
            {' '}Day 1 is {dayName(days[0])}; the record covers {days.length} consecutive days.
          </p>
        </div>
      </section>

      <section aria-labelledby="heatmap-title">
        <div className={styles.sectionHead}>
          <h2 id="heatmap-title">Hour-by-hour workload</h2>
          <p>
            One row per recorded day and one column per UTC hour, calculated from all one-minute observations.
          </p>
        </div>
        <div className={styles.filterRow}>
          <div className={styles.field}>
            <span>Cell value</span>
            <SegmentedControl
              label="Heatmap aggregation"
              value={aggregation}
              options={[
                { value: 'mean', label: 'Mean per minute' },
                { value: 'total', label: 'Total per hour' },
              ]}
              onChange={(value) => onAggregation(value as HeatAggregation)}
            />
          </div>
        </div>
        <div className={styles.heatLayout}>
          <Heatmap grid={grid} aggregation={aggregation} label={info.label} unit={unit} variable={variable} />
          <GridReadingNotes grid={grid} unit={unit} label={info.label} />
        </div>
      </section>
    </div>
  )
}

function cellValue(cell: HourCell, aggregation: HeatAggregation): number | null {
  if (cell.count === 0) return null
  return aggregation === 'mean' ? cell.mean : cell.sum
}

function Heatmap({
  grid,
  aggregation,
  label,
  unit,
  variable,
}: {
  grid: HourGrid
  aggregation: HeatAggregation
  label: string
  unit: string
  variable: WorkloadVariable
}) {
  const values = grid.rows.flat().map((cell) => cellValue(cell, aggregation)).filter((value): value is number => value !== null)
  const low = values.length ? Math.min(...values) : 0
  const high = values.length ? Math.max(...values) : 0
  const span = high - low
  const cellUnit = aggregation === 'mean' ? unit : unit.replace('per minute', 'per hour')
  const description =
    aggregation === 'mean'
      ? `Mean of the one-minute values within each UTC hour, in ${unit}.`
      : `Sum of the one-minute values within each UTC hour, in ${cellUnit}. An hour with all 60 minutes recorded totals 60 times its mean.`

  return (
    <div className={styles.heatPanel}>
      <div className={styles.heatScroll} tabIndex={0} role="region" aria-label="Hour-by-hour heatmap, scrollable">
        <table className={styles.heatmap}>
          <caption className="srOnly">
            {label}: {description} Rows are days, columns are UTC hours.
          </caption>
          <thead>
            <tr>
              <th scope="col" className={styles.heatCorner}>Date (UTC)</th>
              {Array.from({ length: 24 }, (_, hour) => (
                <th key={hour} scope="col" abbr={`${String(hour).padStart(2, '0')}:00 UTC`}>
                  {String(hour).padStart(2, '0')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((row) => (
              <tr key={row[0].day.index}>
                <th scope="row">{dayName(row[0].day)}</th>
                {row.map((cell) => {
                  const value = cellValue(cell, aggregation)
                  if (value === null) {
                    return <td key={cell.hour} className={styles.heatEmpty} aria-label={`${dayName(cell.day)}, hour ${cell.hour}: no observations`}>–</td>
                  }
                  const share = span > 0 ? (value - low) / span : 0
                  const style = {
                    '--heat': `${Math.round(share * 100)}%`,
                    color: share > 0.55 ? 'var(--scale-ink-strong)' : 'var(--text)',
                  } as CSSProperties
                  const hourText = `${String(cell.hour).padStart(2, '0')}:00–${String(cell.hour).padStart(2, '0')}:59 UTC`
                  const full = `${dayName(cell.day)}, ${hourText}: ${aggregation === 'mean' ? 'mean' : 'total'} ${aggregation === 'mean' ? formatFixed(value) : formatValue(value)} ${cellUnit} from ${cell.count} minutes`
                  return (
                    <td key={cell.hour} className={styles.heatCell} style={style} title={full} aria-label={full}>
                      {formatCompactValue(value)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.scaleLegend}>
        <span className={styles.scaleLabel}>{formatValue(Math.round(low))}</span>
        <span className={styles.sequentialBar} aria-hidden="true" />
        <span className={styles.scaleLabel}>{formatValue(Math.round(high))}</span>
        <span className={styles.muted}>{cellUnit}</span>
        <Button
          variant="ghost"
          onClick={() =>
            downloadCsv(
              `cloudcast-hourly-${variable}.csv`,
              ['date_utc', 'hour_start_utc', 'minutes_observed', `${variable}_mean_per_minute`, `${variable}_total_for_hour`],
              grid.rows.flat().map((cell) => [cell.day.date, `${String(cell.hour).padStart(2, '0')}:00`, cell.count, cell.mean, cell.count ? cell.sum : null]),
            )
          }
        >
          Export hourly values
        </Button>
      </div>
      <p className={styles.caption}>
        {description} Color runs from the lowest to the highest cell shown. Column 14, for example, covers 14:00–14:59 UTC.
      </p>
    </div>
  )
}

function GridReadingNotes({ grid, unit, label }: { grid: HourGrid; unit: string; label: string }) {
  const reading = readGrid(grid)
  if (!reading) {
    return <p className={styles.notice}>Some hours have no observations, so no summary is drawn.</p>
  }
  const highestDay = reading.dayMeans.reduce((best, item) => (item.mean > best.mean ? item : best))
  const lowestDay = reading.dayMeans.reduce((best, item) => (item.mean < best.mean ? item : best))
  const peakHour = reading.hourMeans.reduce((best, item) => (item.mean > best.mean ? item : best))
  const lowHour = reading.hourMeans.reduce((best, item) => (item.mean < best.mean ? item : best))
  const hour = (value: number) => `${String(value).padStart(2, '0')}:00–${String(value).padStart(2, '0')}:59`
  const spread = (highestDay.mean - lowestDay.mean) / lowestDay.mean

  return (
    <aside className={styles.reading} aria-labelledby="grid-reading-title">
      <h2 id="grid-reading-title">In this record</h2>
      <p className={styles.readingSub}>{label}, mean {unit}</p>
      <dl className={styles.facts}>
        <div>
          <dt>Busiest hour</dt>
          <dd>{dayName(reading.busiest.day)}, {hour(reading.busiest.hour)} UTC: {formatValue(Math.round(reading.busiest.mean ?? 0))}</dd>
        </div>
        <div>
          <dt>Quietest hour</dt>
          <dd>{dayName(reading.quietest.day)}, {hour(reading.quietest.hour)} UTC: {formatValue(Math.round(reading.quietest.mean ?? 0))}</dd>
        </div>
        <div>
          <dt>Daily means</dt>
          <dd>
            From {formatValue(Math.round(lowestDay.mean))} on {dayName(lowestDay.day)} to {formatValue(Math.round(highestDay.mean))} on {dayName(highestDay.day)}, {formatShare(spread)} higher.
          </dd>
        </div>
        <div>
          <dt>Across all {formatCount(grid.days.length)} days</dt>
          <dd>
            {hour(peakHour.hour)} UTC had the highest average and {hour(lowHour.hour)} UTC the lowest.
          </dd>
        </div>
      </dl>
      <p className={styles.note}>
        These describe {formatCount(grid.days.length)} recorded days only. That is too short to establish a weekly or long-term pattern.
      </p>
    </aside>
  )
}
