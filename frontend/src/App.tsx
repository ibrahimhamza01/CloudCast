import { QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'

import { LoadingState } from './components/ui/LoadingState.tsx'
import { ThemeProvider } from './hooks/useTheme.tsx'
import { AppLayout } from './layouts/AppLayout.tsx'
import { MethodologyPage } from './pages/Methodology/MethodologyPage.tsx'
import { ModelComparisonPage } from './pages/ModelComparison/ModelComparisonPage.tsx'
import { ModelDiagnosticsPage } from './pages/ModelDiagnostics/ModelDiagnosticsPage.tsx'
import { NotFoundPage } from './pages/NotFound/NotFoundPage.tsx'
import { TimeSeriesAnalysisPage } from './pages/TimeSeriesAnalysis/TimeSeriesAnalysisPage.tsx'
import { queryClient } from './services/queryClient.ts'

const HomePage = lazy(() => import('./pages/Home/HomePage.tsx'))
const ForecastLabPage = lazy(() => import('./pages/ForecastLab/ForecastLabPage.tsx'))
const DataExplorerPage = lazy(() => import('./pages/DataExplorer/DataExplorerPage.tsx'))

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <ThemeProvider>
          <BrowserRouter>
            <Routes>
              <Route element={<AppLayout />}>
                <Route
                  index
                  element={
                    <Suspense fallback={<LoadingState label="Loading CloudCast" />}>
                      <HomePage />
                    </Suspense>
                  }
                />
                <Route
                  path="forecast"
                  element={
                    <Suspense fallback={<LoadingState label="Loading the forecasting workspace" />}>
                      <ForecastLabPage />
                    </Suspense>
                  }
                />
                <Route
                  path="data"
                  element={
                    <Suspense fallback={<LoadingState label="Loading the data workspace" />}>
                      <DataExplorerPage />
                    </Suspense>
                  }
                />
                <Route path="analysis" element={<TimeSeriesAnalysisPage />} />
                <Route path="models" element={<ModelComparisonPage />} />
                <Route path="diagnostics" element={<ModelDiagnosticsPage />} />
                <Route path="methodology" element={<MethodologyPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}
