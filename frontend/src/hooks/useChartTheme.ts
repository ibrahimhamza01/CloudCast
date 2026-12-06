import { useEffect, useState } from 'react'

import { readChartPalette, type ChartPalette } from '../styles/charts.ts'

export function useChartTheme(): ChartPalette {
  const [palette, setPalette] = useState(readChartPalette)

  useEffect(() => {
    const update = () => setPalette(readChartPalette())
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  return palette
}
