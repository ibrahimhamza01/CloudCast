import createPlotlyComponent from 'react-plotly.js/factory'
import Plotly from 'plotly.js-basic-dist'

const Plot = createPlotlyComponent(Plotly)

type CloudChartProps = {
  data: object[]
  layout: object
  revision?: string | number
  scrollZoom?: boolean
}

export function CloudChart({ data, layout, revision, scrollZoom = true }: CloudChartProps) {
  return (
    <Plot
      key={typeof revision === 'string' ? revision : undefined}
      data={data}
      layout={layout}
      revision={typeof revision === 'number' ? revision : undefined}
      config={{
        displayModeBar: false,
        displaylogo: false,
        responsive: true,
        scrollZoom,
        doubleClick: scrollZoom ? 'reset' : false,
      }}
      useResizeHandler
      style={{ width: '100%', height: '100%' }}
    />
  )
}
