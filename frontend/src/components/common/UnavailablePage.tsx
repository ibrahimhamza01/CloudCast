import { PageHeader } from '../ui/PageHeader.tsx'
import { TextLink } from '../ui/Button.tsx'
import { EmptyState } from '../ui/EmptyState.tsx'
import styles from './UnavailablePage.module.css'

type UnavailablePageProps = {
  title: string
  description: string
  homeTo?: string
  homeLabel?: string
}

export function UnavailablePage({
  title,
  description,
  homeTo = '/',
  homeLabel = 'Back to Home',
}: UnavailablePageProps) {
  return (
    <div className={styles.page}>
      <PageHeader title={title} subtitle={description} />
      <EmptyState
        title="Not available in this phase"
        message="This section is part of CloudCast. It does not show placeholder metrics or simulated results."
      />
      <p className={styles.back}>
        <TextLink to={homeTo}>{homeLabel}</TextLink>
      </p>
    </div>
  )
}
