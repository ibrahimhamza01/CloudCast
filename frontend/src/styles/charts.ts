export type ChartPalette = {
  background: string
  text: string
  fontSize: number
  muted: string
  grid: string
  series: string[]
  observed: string
  forecast: string
  wash: string
  origin: string
  canvas: string
  partitionOpacity: number
  partitions: {
    estimation: string
    validation: string
    test: string
  }
}

export function readChartPalette(): ChartPalette {
  const style = getComputedStyle(document.documentElement)
  const pick = (name: string) => style.getPropertyValue(name).trim()
  return {
    background: pick('--surface'),
    text: pick('--text'),
    fontSize: Number.parseFloat(pick('--text-chart')) || 13,
    muted: pick('--text-secondary'),
    grid: pick('--border'),
    series: [pick('--chart-1'), pick('--chart-2'), pick('--chart-3'), pick('--chart-4'), pick('--chart-5')],
    observed: pick('--chart-observed'),
    forecast: pick('--chart-1'),
    wash: pick('--chart-wash'),
    origin: pick('--chart-origin'),
    canvas: pick('--bg'),
    partitionOpacity: Number(pick('--partition-opacity')) || 0.72,
    partitions: {
      estimation: pick('--partition-estimation'),
      validation: pick('--partition-validation'),
      test: pick('--partition-test'),
    },
  }
}

export function chartFont(palette: ChartPalette, size = palette.fontSize) {
  return {
    family: 'Geist Variable, Segoe UI, sans-serif',
    color: palette.muted,
    size,
  }
}

export function baseLayout(palette: ChartPalette) {
  const font = chartFont(palette)
  return {
    paper_bgcolor: palette.background,
    plot_bgcolor: palette.background,
    font,
    margin: { l: 68, r: 16, t: 8, b: 56 },
    hovermode: 'closest' as const,
    hoverlabel: {
      bgcolor: palette.background,
      bordercolor: palette.grid,
      font: { ...font, color: palette.text },
    },
    legend: {
      orientation: 'h' as const,
      y: -0.22,
      x: 0,
      font: { ...font, color: palette.text },
    },
    xaxis: {
      automargin: true,
      showgrid: false,
      zeroline: false,
      showline: false,
      tickfont: font,
      title: { font, standoff: 8 },
    },
    yaxis: {
      automargin: true,
      showgrid: true,
      gridcolor: palette.grid,
      gridwidth: 1,
      zeroline: false,
      showline: false,
      tickfont: font,
      separatethousands: true,
      title: { font, standoff: 8 },
    },
  }
}
