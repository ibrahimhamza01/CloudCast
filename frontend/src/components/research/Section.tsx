import { useId, type ReactNode } from 'react'

import styles from './Research.module.css'

type SectionProps = {
  title: string
  finding?: ReactNode
  children: ReactNode
}

/** A research question, its plain-language answer, then the evidence. */
export function Section({ title, finding, children }: SectionProps) {
  const id = useId()
  return (
    <section className={styles.section} aria-labelledby={id}>
      <header className={styles.sectionHead}>
        <h2 id={id}>{title}</h2>
        {finding ? <p className={styles.finding}>{finding}</p> : null}
      </header>
      {children}
    </section>
  )
}

export function Sections({ children }: { children: ReactNode }) {
  return <div className={styles.sections}>{children}</div>
}

type Fact = { label: string; value: ReactNode }

export function ResearchHeader({ title, lede, facts }: { title: string; lede: ReactNode; facts?: Fact[] }) {
  return (
    <header className={styles.intro}>
      <h1>{title}</h1>
      <p className={styles.lede}>{lede}</p>
      {facts ? (
        <dl className={styles.factStrip}>
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </header>
  )
}