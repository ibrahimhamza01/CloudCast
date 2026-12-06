import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { ErrorState } from '../ui/ErrorState.tsx'
import { LoadingState } from '../ui/LoadingState.tsx'
import { ApiError } from '../../services/api.ts'

type QueryViewProps<T> = {
  query: UseQueryResult<T>
  label: string
  title: string
  children: (data: T) => ReactNode
}

/** Loading, failure with retry, and success for one research request. */
export function QueryView<T>({ query, label, title, children }: QueryViewProps<T>) {
  if (query.isPending) return <LoadingState label={label} />
  if (query.isError) {
    const message = query.error instanceof ApiError ? query.error.message : 'The research results could not be loaded.'
    return <ErrorState title={title} message={message} onRetry={() => void query.refetch()} />
  }
  return <>{children(query.data)}</>
}
