import type { ReactNode } from 'react'

import styles from './Panel.module.css'

type PanelProps = {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
}

export function Panel({ title, description, actions, children }: PanelProps) {
  return (
    <section className={styles.panel}>
      <header className={styles.header}>
        <div>
          <h2>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </header>
      {children}
    </section>
  )
}
