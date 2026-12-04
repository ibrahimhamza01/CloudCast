import { NavLink } from 'react-router-dom'

import { Mark } from '../components/common/Mark.tsx'
import { SegmentedControl } from '../components/ui/SegmentedControl.tsx'
import { useTheme } from '../hooks/useTheme.tsx'
import { useDataset } from '../services/queries.ts'
import { formatCount } from '../utils/format.ts'
import { formatUtc } from '../utils/time.ts'
import { NAV_GROUPS, type NavItem } from './navigation.ts'
import styles from './Sidebar.module.css'

function NavItems({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  return (
    <ul>
      {items.map((item) => {
        const Icon = item.icon
        return (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              className={styles.link}
              onClick={onNavigate}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          </li>
        )
      })}
    </ul>
  )
}

export function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const { appearance, setAppearance } = useTheme()
  const dataset = useDataset()
  const identity = dataset.data
    ? `${formatCount(dataset.data.observation_count)} min · ${formatUtc(dataset.data.range.start)} – ${formatUtc(dataset.data.range.end)}`
    : dataset.isError
      ? 'Dataset unavailable'
      : 'Loading dataset'

  return (
    <div className={styles.body}>
      <div className={styles.brand}>
        <Mark />
        <div>
          <strong>CloudCast</strong>
          <span>Workload forecasting</span>
        </div>
      </div>
      <nav className={styles.nav} aria-label="Primary">
        {NAV_GROUPS.map((group) => (
          <section key={group.label}>
            <h2>{group.label}</h2>
            <NavItems items={group.items} onNavigate={onNavigate} />
          </section>
        ))}
      </nav>
      <footer className={styles.footer}>
        <SegmentedControl
          label="Appearance"
          value={appearance}
          onChange={(value) => setAppearance(value as typeof appearance)}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'system', label: 'System' },
          ]}
        />
        <p>{identity}</p>
      </footer>
    </div>
  )
}

export function Sidebar() {
  return (
    <aside className={styles.sidebar}>
      <SidebarBody />
    </aside>
  )
}
