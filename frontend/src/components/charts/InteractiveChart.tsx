import { useMemo, useState, type ReactNode } from 'react'

import { ChartErrorBoundary, ChartFrame } from './ChartFrame.tsx'
import { ChartTools, type DragMode } from './ChartTools.tsx'
import { CloudChart } from './CloudChart.tsx'
import { downloadCsv } from '../../utils/csv.ts'
import styles from './ChartTools.module.css'

export type ChartExport = {
  fileName: string
  headers: string[]
  rows: () => Array<Array<string | number | null>>
  available: boolean
}

type InteractiveChartProps = {
  data: object[]
  layout: Record<string, unknown>
  viewKey: string
  exportCsv: ChartExport
  toolbar?: ReactNode
  height?: number
  emptyLabel: string
}

/** Plotly figure with the shared frame, fullscreen control, and Tools menu. */
export function InteractiveChart({ data, layout, viewKey, exportCsv, toolbar, height = 440, emptyLabel }: InteractiveChartProps) {
  const [dragmode, setDragmode] = useState<DragMode>('zoom')
  const [resetToken, setResetToken] = useState(0)
  const lock = `${viewKey}|${resetToken}`

  const merged = useMemo(() => {
    const axis = (key: string) => ({ ...(layout[key] as object | undefined), uirevision: lock })
    const extra: Record<string, unknown> = {}
    for (const key of Object.keys(layout)) {
      if (/^[xy]axis\d*$/.test(key)) extra[key] = axis(key)
    }
    return { ...layout, ...extra, dragmode, uirevision: lock }
  }, [dragmode, layout, lock])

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
              onExport={() => downloadCsv(exportCsv.fileName, exportCsv.headers, exportCsv.rows())}
              exportDisabled={!exportCsv.available}
            />
          </>
        }
      >
        {data.length > 0 ? (
          <CloudChart data={data} layout={merged} revision={resetToken} />
        ) : (
          <p className={styles.status}>{emptyLabel}</p>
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
