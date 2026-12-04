import { UnavailablePage } from '../../components/common/UnavailablePage.tsx'

export function DataExplorerPage() {
  return (
    <UnavailablePage
      title="Explore Data"
      description="Inspect minute-level generated-token demand from the Azure inference trace."
      homeTo="/#dataset"
      homeLabel="View the dataset on Home"
    />
  )
}
