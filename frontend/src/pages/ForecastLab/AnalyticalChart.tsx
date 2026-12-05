import { Download, Hand, RotateCcw, ZoomIn } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { ChartErrorBoundary, ChartFrame } from '../../components/charts/ChartFrame.tsx'
import { CloudChart } from '../../components/charts/CloudChart.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { useChartTheme } from '../../hooks/useChartTheme.ts'
import { baseLayout } from '../../styles/charts.ts'
import { downloadCsv } from '../../utils/csv.ts'
import { toPlotDate } from '../../utils/time.ts'
import styles from './ForecastLab.module.css'

export type ChartLine = {
  name: string
  minutes: string[]
  values: number[]
  hover: string[]
  color: string
  width?: number
}

type Mark = {
  at: string
  label: string
  regionEnd?: string
}

type AnalyticalChartProps = {
  lines: ChartLine[]
  mark?: Mark
  yTitle: string
  viewKey: string
  followKey?: string
  exportName: string
  exportHeaders: string[]
  exportRows: Array<Array<string | number | null>>
  toolbar?: ReactNode
  height?: number
  emptyLabel: string
}

type DragMode = 'zoom' | 'pan'

function tickFormat(start: string, end: string): string {
  const span = Date.parse(end) - Date.parse(start)
  if (!Number.isFinite(span) || span <= 6 * 60 * 60 * 1000) return '%H:%M'
  if (span <= 36 * 60 * 60 * 1000) return '%d %b %H:%M'
  return '%d %b'
}

function ChartTools({
  dragmode,
  onDragmode,
  onReset,
  onExport,
  exportDisabled,
}: {
  dragmode: DragMode
  onDragmode: (mode: DragMode) => void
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
          <button type="button" role="menuitem" onClick={() => { onExport(); setOpen(false) }} disabled={exportDisabled}>
            <Download size={15} strokeWidth={1.75} aria-hidden="true" />
            Export CSV
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function AnalyticalChart({
  lines,
  mark,
  yTitle,
  viewKey,
  followKey,
  exportName,
  exportHeaders,
  exportRows,
  toolbar,
  height = 440,
  emptyLabel,
}: AnalyticalChartProps) {
  const palette = useChartTheme()
  const [dragmode, setDragmode] = useState<DragMode>('zoom')
  const [resetToken, setResetToken] = useState(0)
  const drawn = lines.some((line) => line.minutes.length > 0)

  const layout = useMemo(() => {
    const base = baseLayout(palette)
    let start = ''
    let end = ''
    for (const line of lines) {
      for (const minute of line.minutes) {
        if (!start || minute < start) start = minute
        if (minute > end) end = minute
      }
    }
    if (mark) {
      if (!start || mark.at < start) start = mark.at
      const region = mark.regionEnd && mark.regionEnd > mark.at ? mark.regionEnd : mark.at
      if (region > end) end = region
    }
    const lock = `${viewKey}|${resetToken}|${followKey ?? 'hold'}|${palette.canvas}`
    const shapes: object[] = []
    const annotations: object[] = []
    if (mark) {
      const x = toPlotDate(mark.at)
      if (mark.regionEnd && mark.regionEnd > mark.at) {
        shapes.push({
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: x,
          x1: toPlotDate(mark.regionEnd),
          y0: 0,
          y1: 1,
          fillcolor: palette.wash,
          line: { width: 0 },
          layer: 'below',
        })
      }
      shapes.push({
        type: 'line',
        xref: 'x',
        yref: 'paper',
        x0: x,
        x1: x,
        y0: 0,
        y1: 1,
        line: { color: palette.origin, width: 1 },
      })
      annotations.push({
        x,
        y: 1,
        xref: 'x',
        yref: 'paper',
        xanchor: 'left',
        yanchor: 'bottom',
        xshift: 6,
        text: mark.label,
        showarrow: false,
        font: { family: base.font.family, size: 11, color: palette.muted },
      })
    }
    return {
      ...base,
      dragmode,
      showlegend: false,
      margin: { l: 72, r: 12, t: 28, b: 48 },
      uirevision: lock,
      shapes,
      annotations,
      xaxis: {
        ...base.xaxis,
        title: { text: 'Time (UTC)', font: base.font },
        tickformat: start && end ? tickFormat(start, end) : '%H:%M',
        uirevision: lock,
      },
      yaxis: {
        ...base.yaxis,
        title: { text: yTitle, font: base.font },
        tickformat: ',.0f',
        uirevision: lock,
      },
    }
  }, [dragmode, followKey, lines, mark, palette, resetToken, viewKey, yTitle])

  const data = lines.map((line) => {
    const single = line.minutes.length < 2
    return {
      type: 'scatter',
      mode: single ? 'markers' : 'lines',
      name: line.name,
      x: line.minutes.map((minute) => toPlotDate(minute)),
      y: line.values,
      customdata: line.hover,
      hovertemplate: '%{customdata}<extra></extra>',
      line: { color: line.color, width: line.width ?? 1.6 },
      marker: { color: line.color, size: 7 },
    }
  })

  return (
    <ChartErrorBoundary>
      <ChartFrame
        height={height}
        toolbar={
          <>
            {toolbar}
            <ChartTools
              dragmode={dragmode}
              onDragmode={setDragmode}
              onReset={() => setResetToken((value) => value + 1)}
              onExport={() => downloadCsv(exportName, exportHeaders, exportRows)}
              exportDisabled={exportRows.length === 0}
            />
          </>
        }
      >
        {drawn ? (
          <CloudChart data={data} layout={layout} revision={resetToken} />
        ) : (
          <p className={styles.plotStatus}>{emptyLabel}</p>
        )}
      </ChartFrame>
      <p className={styles.hint}>
        {dragmode === 'zoom'
          ? 'Scroll or drag to zoom. Double-click to reset the view.'
          : 'Drag to pan. Double-click to reset the view.'}
      </p>
    </ChartErrorBoundary>
  )
}
