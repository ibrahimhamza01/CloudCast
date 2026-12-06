import { QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'

import { LoadingState } from './components/ui/LoadingState.tsx'
import { ThemeProvider } from './hooks/useTheme.tsx'
import { AppLayout } from './layouts/AppLayout.tsx'
import { NotFoundPage } from './pages/NotFound/NotFoundPage.tsx'
import { queryClient } from './services/queryClient.ts'

const HomePage = lazy(() => import('./pages/Home/HomePage.tsx'))
const ForecastLabPage = lazy(() => import('./pages/ForecastLab/ForecastLabPage.tsx'))
const DataExplorerPage = lazy(() => import('./pages/DataExplorer/DataExplorerPage.tsx'))
const TimeSeriesAnalysisPage = lazy(() => import('./pages/TimeSeriesAnalysis/TimeSeriesAnalysisPage.tsx'))
const ModelComparisonPage = lazy(() => import('./pages/ModelComparison/ModelComparisonPage.tsx'))
const ModelDiagnosticsPage = lazy(() => import('./pages/ModelDiagnostics/ModelDiagnosticsPage.tsx'))
const MethodologyPage = lazy(() => import('./pages/Methodology/MethodologyPage.tsx'))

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
                <Route
                  path="analysis"
                  element={
                    <Suspense fallback={<LoadingState label="Loading the statistical analysis" />}>
                      <TimeSeriesAnalysisPage />
                    </Suspense>
                  }
                />
                <Route
                  path="models"
                  element={
                    <Suspense fallback={<LoadingState label="Loading the model performance results" />}>
                      <ModelComparisonPage />
                    </Suspense>
                  }
                />
                <Route
                  path="diagnostics"
                  element={
                    <Suspense fallback={<LoadingState label="Loading the model diagnostics" />}>
                      <ModelDiagnosticsPage />
                    </Suspense>
                  }
                />
                <Route
                  path="methodology"
                  element={
                    <Suspense fallback={<LoadingState label="Loading the research overview" />}>
                      <MethodologyPage />
                    </Suspense>
                  }
                />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}
