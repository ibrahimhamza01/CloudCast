import { Link, Outlet } from 'react-router-dom'

import { ResearchReportLink } from '../components/research/ResearchReport.tsx'
import { datasetLicenseUrl, datasetUrl, repositoryUrl } from '../projectLinks.ts'
import { Header } from './Header.tsx'
import styles from './AppLayout.module.css'

export function AppLayout() {
  return (
    <div className={styles.shell}>
      <a className={styles.skip} href="#content">
        Skip to content
      </a>
      <Header />
      <main id="content" className={styles.content}>
        <div className={styles.frame}>
          <Outlet />
        </div>
      </main>
      <footer className={styles.footer}>
        <div className={`${styles.frame} ${styles.footerContent}`}>
          <div>
            <p><strong>CloudCast</strong> · LLM inference workload forecasting</p>
            <p>Syed Ibrahim Hamza · DATS 6313 · The George Washington University</p>
          </div>
          <nav className={styles.footerLinks} aria-label="Project resources">
            <a href={repositoryUrl}>GitHub</a>
            <a href={datasetUrl}>Microsoft Azure dataset</a>
            <a href={datasetLicenseUrl}>CC BY 4.0</a>
            <ResearchReportLink>Research Report</ResearchReportLink>
            <Link to="/methodology">About the Research</Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
