import { NavLink } from 'react-router-dom'

import { NAV_GROUPS } from './navigation.ts'
import styles from './PrimaryNav.module.css'

type PrimaryNavProps = {
  variant: 'bar' | 'drawer'
  onNavigate?: () => void
}

export function PrimaryNav({ variant, onNavigate }: PrimaryNavProps) {
  return (
    <nav className={variant === 'bar' ? styles.bar : styles.drawer} aria-label="Primary">
      {NAV_GROUPS.map((group, index) => (
        <div key={group.label} className={styles.group} role="group" aria-label={group.label}>
          {variant === 'bar' && index > 0 ? <span className={styles.rule} aria-hidden="true" /> : null}
          {variant === 'drawer' ? <h2>{group.label}</h2> : null}
          <ul>
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} onClick={onNavigate}>
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}
