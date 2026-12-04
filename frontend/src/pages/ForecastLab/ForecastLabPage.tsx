import { UnavailablePage } from '../../components/common/UnavailablePage.tsx'

export function ForecastLabPage() {
  return (
    <UnavailablePage
      title="Forecast"
      description="Choose a minute in the historical trace and compare the selected model’s forecast with the demand that followed."
      homeTo="/#forecast"
      homeLabel="View the forecast on Home"
    />
  )
}
