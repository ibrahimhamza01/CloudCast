import { Download, Hand, RotateCcw, ZoomIn } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ChartErrorBoundary, ChartFrame } from '../../components/charts/ChartFrame.tsx'
import { CloudChart } from '../../components/charts/CloudChart.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { SegmentedControl } from '../../components/ui/SegmentedControl.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { baseLayout } from '../../styles/charts.ts'
import type { DatasetPartitions, SeriesResponse, WorkloadColumn } from '../../types/api.ts'
import { downloadCsv } from '../../utils/csv.ts'
import { formatCount } from '../../utils/format.ts'
import { dateInputValue, formatUtc, toPlotDate } from '../../utils/time.ts'
import styles from './Overview.module.css'

const SERIES_OPTIONS: Array<{ value: WorkloadColumn; label: string }> = [
  { value: 'total_generated_tokens', label: 'Combined' },
  { value: 'conversation_generated_tokens', label: 'Conversation' },
  { value: 'code_generated_tokens', label: 'Code completion' },
]

type RangeKey = 'all' | 'estimation' | 'validation' | 'test' | 'custom'

type WorkloadChartProps = {
  series: SeriesResponse
  partitions: DatasetPartitions
  rangeStart: string
  rangeEnd: string
  quietBands?: boolean
}

function ChartTools({
  dragmode,
  onDragmode,
  onReset,
  onExport,
  exportDisabled,
}: {
  dragmode: 'zoom' | 'pan'
  onDragmode: (mode: 'zoom' | 'pan') => void
  onReset: () => void
  onExport: () => void
  exportDisabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const menu = rootRef.current?.querySelector<HTMLElement>('[role="menu"] button')
    menu?.focus()
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className={styles.tools} ref={rootRef}>
      <Button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Tools
      </Button>
      {open ? (
        <div role="menu" className={styles.toolsMenu} aria-label="Chart tools">
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dragmode === 'zoom'}
            onClick={() => {
              onDragmode('zoom')
              setOpen(false)
            }}
          >
            <ZoomIn size={15} strokeWidth={1.75} aria-hidden="true" />
            Zoom
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dragmode === 'pan'}
            onClick={() => {
              onDragmode('pan')
              setOpen(false)
            }}
          >
            <Hand size={15} strokeWidth={1.75} aria-hidden="true" />
            Pan
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onReset()
              setOpen(false)
            }}
          >
            <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />
            Reset view
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onExport()
              setOpen(false)
            }}
            disabled={exportDisabled}
          >
            <Download size={15} strokeWidth={1.75} aria-hidden="true" />
            Export CSV
          </button>
        </div>
      ) : null}
    </div>
  )
}

function midpoint(start: string, end: string): string {
  return new Date((Date.parse(start) + Date.parse(end)) / 2).toISOString()
}

export function WorkloadChart({ series, partitions, rangeStart, rangeEnd, quietBands = false }: WorkloadChartProps) {
  const palette = useChartTheme()
  const [column, setColumn] = useState<WorkloadColumn>('total_generated_tokens')
  const [rangeKey, setRangeKey] = useState<RangeKey>('all')
  const [customStart, setCustomStart] = useState(dateInputValue(rangeStart))
  const [customEnd, setCustomEnd] = useState(dateInputValue(rangeEnd))
  const [dragmode, setDragmode] = useState<'zoom' | 'pan'>('zoom')
  const [resetToken, setResetToken] = useState(0)

  const windows = partitions.estimation_validation_test
  const filtered = useMemo(() => {
    const design = partitions.estimation_validation_test
    const active =
      rangeKey === 'estimation'
        ? design.initial_estimation
        : rangeKey === 'validation'
          ? design.validation
          : rangeKey === 'test'
            ? design.test
            : rangeKey === 'custom'
              ? { start: `${customStart}T00:00:00Z`, end: `${customEnd}T23:59:00Z` }
              : null
    if (rangeKey === 'custom' && customStart > customEnd) return []
    if (!active) return series.observations
    return series.observations.filter((point) => point.minute >= active.start && point.minute <= active.end)
  }, [customEnd, customStart, partitions, rangeKey, series.observations])

  const invalidCustom = rangeKey === 'custom' && customStart > customEnd
  const unit = series.units[column] ?? 'generated tokens/minute'
  const layout = useMemo(() => {
    const base = baseLayout(palette)
    const regions = [
      { name: 'Estimation', window: windows.initial_estimation, color: palette.partitions.estimation },
      { name: 'Validation', window: windows.validation, color: palette.partitions.validation },
      { name: 'Testing', window: windows.test, color: palette.partitions.test },
    ]
    const first = filtered[0]
    const last = filtered[filtered.length - 1]
    return {
      ...base,
      dragmode,
      showlegend: false,
      uirevision: `${rangeKey}-${customStart}-${customEnd}-${resetToken}`,
      xaxis: {
        ...base.xaxis,
        title: { text: 'Time (UTC)', font: base.font },
        tickformat: '%b %d\n%H:%M',
        range: first && last ? [toPlotDate(first.minute), toPlotDate(last.minute)] : undefined,
        uirevision: `${rangeKey}-${customStart}-${customEnd}-${resetToken}`,
      },
      yaxis: {
        ...base.yaxis,
        title: { text: unit, font: base.font },
        uirevision: `${rangeKey}-${column}-${resetToken}`,
      },
      shapes: regions.map((region) => ({
        type: 'rect',
        xref: 'x',
        yref: 'paper',
        x0: toPlotDate(region.window.start),
        x1: toPlotDate(region.window.end),
        y0: 0,
        y1: 1,
        fillcolor: region.color,
        opacity: quietBands ? palette.partitionOpacity * 0.4 : palette.partitionOpacity,
        line: { width: 0 },
        layer: 'below',
      })),
      annotations: quietBands ? [] : regions.map((region) => ({
        x: toPlotDate(midpoint(region.window.start, region.window.end)),
        y: 0.98,
        xref: 'x',
        yref: 'paper',
        text: region.name,
        showarrow: false,
        yanchor: 'top',
        font: { size: 11, color: palette.muted, family: base.font.family },
      })),
    }
  }, [column, customEnd, customStart, dragmode, filtered, palette, quietBands, rangeKey, resetToken, unit, windows])

  const data = [
    {
      type: 'scatter',
      mode: 'lines',
      name: SERIES_OPTIONS.find((option) => option.value === column)?.label ?? column,
      x: filtered.map((point) => toPlotDate(point.minute)),
      y: filtered.map((point) => point[column]),
      customdata: filtered.map((point) => formatUtc(point.minute, true)),
      hovertemplate: '%{customdata}<br>%{y:,.0f}<extra></extra>',
      line: { color: palette.series[0], width: 1.2 },
    },
  ]

  function exportCsv() {
    downloadCsv(
      `cloudcast-${column}.csv`,
      ['minute', column],
      filtered.map((point) => [point.minute, point[column]]),
    )
  }

  const resolution =
    series.resolution.method === 'full_resolution'
      ? `${formatCount(filtered.length)} of ${formatCount(series.resolution.observations_available)} minutes · full resolution`
      : `${formatCount(filtered.length)} minutes · ${series.resolution.method} (${series.resolution.purpose})`

  return (
    <ChartErrorBoundary>
      <ChartFrame
        height={300}
        toolbar={
          <>
            <SegmentedControl
              label="Workload series"
              value={column}
              options={SERIES_OPTIONS}
              onChange={(value) => setColumn(value as WorkloadColumn)}
            />
            <Select
              label="Range"
              value={rangeKey}
              onChange={(event) => setRangeKey(event.target.value as RangeKey)}
              options={[
                { value: 'all', label: 'Full sample' },
                { value: 'estimation', label: 'Estimation' },
                { value: 'validation', label: 'Validation' },
                { value: 'test', label: 'Testing' },
                { value: 'custom', label: 'Custom dates' },
              ]}
            />
            {rangeKey === 'custom' ? (
              <>
                <label className={styles.dateField}>
                  Start
                  <input
                    type="date"
                    value={customStart}
                    min={dateInputValue(rangeStart)}
                    max={dateInputValue(rangeEnd)}
                    onChange={(event) => setCustomStart(event.target.value)}
                  />
                </label>
                <label className={styles.dateField}>
                  End
                  <input
                    type="date"
                    value={customEnd}
                    min={dateInputValue(rangeStart)}
                    max={dateInputValue(rangeEnd)}
                    onChange={(event) => setCustomEnd(event.target.value)}
                  />
                </label>
              </>
            ) : null}
            <ChartTools
              dragmode={dragmode}
              onDragmode={setDragmode}
              onReset={() => setResetToken((value) => value + 1)}
              onExport={exportCsv}
              exportDisabled={filtered.length === 0}
            />
          </>
        }
      >
        {invalidCustom ? (
          <p className={styles.inlineNote}>Start must be on or before end.</p>
        ) : filtered.length === 0 ? (
          <p className={styles.inlineNote}>No observations fall in this range.</p>
        ) : (
          <CloudChart data={data} layout={layout} revision={resetToken} />
        )}
      </ChartFrame>
      <div className={styles.chartMeta}>
        <p>{resolution}</p>
        <p>{dragmode === 'zoom' ? 'Scroll or drag to zoom. Double-click to reset.' : 'Drag to pan.'}</p>
        {quietBands ? <p>Faint bands mark estimation, validation, and testing.</p> : (
          <ul className={styles.key}>
            <li><i className={styles.estimation} /> Estimation</li>
            <li><i className={styles.validation} /> Validation</li>
            <li><i className={styles.test} /> Testing</li>
          </ul>
        )}
      </div>
    </ChartErrorBoundary>
  )
}
