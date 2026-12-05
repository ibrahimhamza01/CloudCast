import { useQuery } from '@tanstack/react-query'

import { getJson, postJson } from './api.ts'
import type {
  ComparisonResponse,
  DatasetResponse,
  ForecastResponse,
  ForecastStateResponse,
  OverviewResponse,
  PublishedForecastResponse,
  ReadinessResponse,
  ReplayCatalogResponse,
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

export type ForecastRequest = {
  origin: string
  horizon: number
  parameter_set: 'operational' | 'validation'
}

export function useForecastResult(request: ForecastRequest | null) {
  return useQuery({
    queryKey: ['forecast', 'run', request?.origin, request?.horizon, request?.parameter_set],
    enabled: request !== null,
    queryFn: ({ signal }) => postJson<ForecastResponse>('/api/forecast', request, signal),
  })
}

export function useHistoryWindow(start: string | null, end: string | null) {
  return useQuery({
    queryKey: ['series', 'window', start, end, 'total_generated_tokens'],
    enabled: Boolean(start && end),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        start: start ?? '',
        end: end ?? '',
        columns: 'total_generated_tokens',
      })
      return getJson<SeriesResponse>(`/api/series?${params}`, signal)
    },
  })
}

export function usePublishedForecast(enabled: boolean) {
  return useQuery({
    queryKey: ['forecast', 'published'],
    enabled,
    queryFn: ({ signal }) => getJson<PublishedForecastResponse>('/api/forecast/published', signal),
  })
}

export function useComparison(protocol: string | null, horizon: number | null) {
  return useQuery({
    queryKey: ['comparison', protocol, horizon],
    enabled: Boolean(protocol) && horizon !== null,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        protocol: protocol ?? '',
        horizon: String(horizon),
      })
      return getJson<ComparisonResponse>(`/api/comparison?${params}`, signal)
    },
  })
}

export function useReplayCatalog() {
  return useQuery({
    queryKey: ['replay-catalog'],
    staleTime: 10 * 60 * 1000,
    queryFn: ({ signal }) => getJson<ReplayCatalogResponse>('/api/forecast/replay/catalog', signal),
  })
}

export function useReplayRecords(
  selection: { split: string; horizon: number; model: string; scale: string } | null,
) {
  return useQuery({
    queryKey: ['replay', 'records', selection],
    enabled: selection !== null,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        split: selection?.split ?? '',
        horizon: String(selection?.horizon ?? ''),
        model: selection?.model ?? '',
        scale: selection?.scale ?? '',
      })
      return getJson<ReplayResponse>(`/api/forecast/replay?${params}`, signal)
    },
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
