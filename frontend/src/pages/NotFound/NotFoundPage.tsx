import { TextLink } from '../../components/ui/Button.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import styles from './NotFound.module.css'

export function NotFoundPage() {
  return (
    <>
      <PageHeader title="Page not found" subtitle="No page is registered at this address." />
      <p className={styles.back}>
        <TextLink to="/">Back to Home</TextLink>
      </p>
    </>
  )
}
