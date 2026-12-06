import { Download, ExternalLink, FileText } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { researchReportFilename, researchReportUrl } from '../../projectLinks.ts'
import button from '../ui/Button.module.css'
import styles from './ResearchReport.module.css'

declare const __CLOUDCAST_REPORT_BYTES__: number | null

const reportBytes = __CLOUDCAST_REPORT_BYTES__
const sectionId = 'research-report'

function formatReportSize(bytes: number): string {
  const unit = bytes < 1_000_000 ? 'kilobyte' : 'megabyte'
  return new Intl.NumberFormat('en-US', { style: 'unit', unit, maximumFractionDigits: 2 })
    .format(bytes / (unit === 'kilobyte' ? 1_000 : 1_000_000))
}

export function ResearchReportLink({ children, className }: { children: ReactNode; className?: string }) {
  return reportBytes === null ? (
    <Link className={className} to={`/methodology#${sectionId}`}>{children}</Link>
  ) : (
    <a className={className} href={researchReportUrl} target="_blank" rel="noreferrer">{children}</a>
  )
}

export function ResearchReport() {
  const section = useRef<HTMLElement>(null)
  const { hash, key } = useLocation()

  useEffect(() => {
    if (hash === `#${sectionId}`) section.current?.scrollIntoView({ block: 'start' })
  }, [hash, key])

  return (
    <section className={styles.report} id={sectionId} ref={section} aria-labelledby={`${sectionId}-title`}>
      <FileText className={styles.icon} size={22} strokeWidth={1.7} aria-hidden="true" />
      <div className={styles.details}>
        <h2 id={`${sectionId}-title`}>CloudCast — Final Research Report</h2>
        <p>Syed Ibrahim Hamza · DATS 6313, Time Series Analysis and Modeling · The George Washington University</p>
        <p>PDF{reportBytes === null ? '' : ` · ${formatReportSize(reportBytes)}`}</p>
        {reportBytes === null ? <p>The final PDF is currently unavailable.</p> : null}
      </div>
      {reportBytes !== null ? (
        <div className={styles.actions}>
          <a className={`${button.button} ${button.primary}`} href={researchReportUrl} download={researchReportFilename}>
            <Download size={16} aria-hidden="true" /> Download report
          </a>
          <a className={`${button.button} ${button.secondary}`} href={researchReportUrl} target="_blank" rel="noreferrer">
            View PDF <ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
      ) : null}
    </section>
  )
}
