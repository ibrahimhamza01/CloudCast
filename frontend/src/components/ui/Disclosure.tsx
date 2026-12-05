import { ChevronRight } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'

import styles from './Disclosure.module.css'

type DisclosureProps = {
  title: string
  children: ReactNode
  defaultOpen?: boolean
}

export function Disclosure({ title, children, defaultOpen = false }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen)
  const panelId = useId()

  return (
    <div className={styles.item}>
      <h2>
        <button
          type="button"
          className={styles.trigger}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight className={styles.chevron} size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{title}</span>
        </button>
      </h2>
      <div id={panelId} role="region" hidden={!open}>
        {open ? <div className={styles.panel}>{children}</div> : null}
      </div>
    </div>
  )
}

export function DisclosureGroup({ children }: { children: ReactNode }) {
  return <div className={styles.group}>{children}</div>
}
