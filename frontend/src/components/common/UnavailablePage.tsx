import { EmptyState } from '../ui/EmptyState.tsx'
import { PageHeader } from '../ui/PageHeader.tsx'

type UnavailablePageProps = {
  title: string
  description: string
}

export function UnavailablePage({ title, description }: UnavailablePageProps) {
  return (
    <>
      <PageHeader title={title} subtitle={description} />
      <EmptyState
        title="Not available in this phase"
        message="This route is part of the application shell. It does not show placeholder metrics or simulated charts."
      />
    </>
  )
}
