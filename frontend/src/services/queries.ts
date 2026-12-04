import { useQuery } from '@tanstack/react-query'

import { getJson } from './api.ts'
import type {
  DatasetResponse,
  ForecastStateResponse,
  OverviewResponse,
  ReadinessResponse,
  ReplayResponse,
  SeriesResponse,
} from '../types/api.ts'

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
