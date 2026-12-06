import { baseLayout, type ChartPalette } from '../../styles/charts.ts'
import { formatUtc, toPlotDate } from '../../utils/time.ts'
import type { Series } from '../../types/research.ts'

export type Layout = Omit<ReturnType<typeof baseLayout>, 'xaxis' | 'yaxis'> & Record<string, unknown>

/** Plot-ready UTC times and hover labels for a regular minute series. */
export function minuteAxis(start: string, length: number, stepSeconds = 60) {
  const origin = Date.parse(start)
  const times: string[] = new Array(length)
  const labels: string[] = new Array(length)
  for (let index = 0; index < length; index += 1) {
    const iso = new Date(origin + index * stepSeconds * 1000).toISOString()
    times[index] = toPlotDate(iso)
    labels[index] = formatUtc(iso, true)
  }
  return { times, labels }
}

export function minuteIso(start: string, offset: number, stepSeconds = 60): string {
  return new Date(Date.parse(start) + offset * stepSeconds * 1000).toISOString()
}

/** Correlation bars at integer lags. */
export function correlationBars(lags: number[], values: Series, color: string, name: string, label = 'Correlation') {
  return {
    type: 'bar',
    name,
    x: lags,
    y: values,
    marker: { color },
    hovertemplate: `Lag %{x}<br>${label} %{y:.4f}<extra></extra>`,
  }
}

/** Dashed plus/minus band and a zero line, in paper-wide x coordinates. */
export function bandShapes(bound: number | null, palette: ChartPalette, yref = 'y'): object[] {
  const shapes: object[] = [
    { type: 'line', xref: 'paper', x0: 0, x1: 1, yref, y0: 0, y1: 0, line: { color: palette.muted, width: 1 } },
  ]
  if (bound !== null) {
    for (const y of [bound, -bound]) {
      shapes.push({ type: 'line', xref: 'paper', x0: 0, x1: 1, yref, y0: y, y1: y, line: { color: palette.series[3], width: 1, dash: 'dash' } })
    }
  }
  return shapes
}

export function lagLayout(palette: ChartPalette, xTitle: string, yTitle: string, shapes: object[]): Layout {
  const base = baseLayout(palette)
  return {
    ...base,
    showlegend: false,
    bargap: 0.35,
    margin: { l: 64, r: 12, t: 12, b: 48 },
    shapes,
    xaxis: { ...base.xaxis, title: { text: xTitle, font: base.font }, zeroline: false },
    yaxis: { ...base.yaxis, title: { text: yTitle, font: base.font }, tickformat: '.2f' },
  }
}

/**
 * Vertically stacked panels that share one time axis. Each panel gets its own
 * y-axis; zooming the x-axis moves every panel together.
 */
export function stackedLayout(palette: ChartPalette, titles: string[], options: { gap?: number; xTitle?: string } = {}): Layout {
  const base = baseLayout(palette)
  const gap = options.gap ?? 0.06
  const count = titles.length
  const height = (1 - gap * (count - 1)) / count
  const layout: Layout = {
    ...base,
    showlegend: false,
    margin: { l: 76, r: 12, t: 12, b: 48 },
    xaxis: {
      ...base.xaxis,
      anchor: `y${count === 1 ? '' : count}`,
      title: { text: options.xTitle ?? 'Time (UTC)', font: base.font },
      tickformat: '%d %b\n%H:%M',
    },
  }
  titles.forEach((title, index) => {
    const top = 1 - index * (height + gap)
    const key = index === 0 ? 'yaxis' : `yaxis${index + 1}`
    layout[key] = {
      ...base.yaxis,
      domain: [Math.max(0, top - height), top],
      title: { text: title, font: { ...base.font, size: 11 } },
    }
  })
  return layout
}

export function axisRef(index: number): string {
  return index === 0 ? 'y' : `y${index + 1}`
}
