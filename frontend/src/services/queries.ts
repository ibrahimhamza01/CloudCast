import { useQuery } from '@tanstack/react-query'

import { getJson, postJson } from './api.ts'
import type {
  DatasetResponse,
  ForecastResponse,
  ForecastStateResponse,
  OverviewResponse,
  ReadinessResponse,
  ReplayResponse,
  SeriesResponse,
} from '../types/api.ts'

// Midday on the held-out test day, fixed before the path was inspected.
export const FORECAST_PREVIEW = {
  origin: '2024-05-16T12:00:00Z',
  contextStart: '2024-05-16T11:30:00Z',
  horizon: 15,
  parameterSet: 'operational',
} as const

const SERIES_COLUMNS = [
  'total_generated_tokens',
  'conversation_generated_tokens',
  'code_generated_tokens',
].join(',')

export function useReadiness() {
  return useQuery({
    queryKey: ['readiness'],
    queryFn: ({ signal }) => getJson<ReadinessResponse>('/api/readiness', signal),
  })
}

export function useDataset() {
  return useQuery({
    queryKey: ['dataset'],
    queryFn: ({ signal }) => getJson<DatasetResponse>('/api/dataset', signal),
  })
}

export function useOverview() {
  return useQuery({
    queryKey: ['overview'],
    queryFn: ({ signal }) => getJson<OverviewResponse>('/api/overview', signal),
  })
}

export function useSeries() {
  return useQuery({
    queryKey: ['series', SERIES_COLUMNS],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ columns: SERIES_COLUMNS })
      return getJson<SeriesResponse>(`/api/series?${params}`, signal)
    },
  })
}

export function usePreviewHistory() {
  return useQuery({
    queryKey: ['series', 'preview', FORECAST_PREVIEW.contextStart, FORECAST_PREVIEW.origin],
    staleTime: 5 * 60 * 1000,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        start: FORECAST_PREVIEW.contextStart,
        end: FORECAST_PREVIEW.origin,
        columns: 'total_generated_tokens',
      })
      return getJson<SeriesResponse>(`/api/series?${params}`, signal)
    },
  })
}

export function usePreviewForecast() {
  return useQuery({
    queryKey: ['forecast', 'preview', FORECAST_PREVIEW.origin, FORECAST_PREVIEW.horizon, FORECAST_PREVIEW.parameterSet],
    staleTime: 5 * 60 * 1000,
    queryFn: ({ signal }) =>
      postJson<ForecastResponse>(
        '/api/forecast',
        {
          origin: FORECAST_PREVIEW.origin,
          horizon: FORECAST_PREVIEW.horizon,
          parameter_set: FORECAST_PREVIEW.parameterSet,
        },
        signal,
      ),
  })
}

export function useForecastState() {
  return useQuery({
    queryKey: ['forecast-state'],
    queryFn: ({ signal }) => getJson<ForecastStateResponse>('/api/forecast/state', signal),
  })
}

export function useTestReplay(model: string | undefined) {
  return useQuery({
    queryKey: ['replay', 'test', 15, model],
    enabled: Boolean(model),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        split: 'test',
        horizon: '15',
        model: model ?? '',
        scale: 'raw',
      })
      return getJson<ReplayResponse>(`/api/forecast/replay?${params}`, signal)
    },
  })
}
