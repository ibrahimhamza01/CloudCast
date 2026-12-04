import createPlotlyComponent from 'react-plotly.js/factory'
import Plotly from 'plotly.js-basic-dist'

const Plot = createPlotlyComponent(Plotly)

type CloudChartProps = {
  data: object[]
  layout: object
  revision?: number
}

export function CloudChart({ data, layout, revision }: CloudChartProps) {
  return (
    <Plot
      data={data}
      layout={layout}
      revision={revision}
      config={{
        displayModeBar: false,
        displaylogo: false,
        responsive: true,
        scrollZoom: true,
        doubleClick: 'reset',
      }}
      useResizeHandler
      style={{ width: '100%', height: '100%' }}
    />
  )
}
