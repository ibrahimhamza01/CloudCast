import type { LucideIcon } from 'lucide-react'
import { Activity, BookOpen, Database, LayoutDashboard, LineChart, Scale, Stethoscope } from 'lucide-react'

export type NavItem = {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
}

export const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/forecast', label: 'Forecast Lab', icon: LineChart },
      { to: '/data', label: 'Data Explorer', icon: Database },
    ],
  },
  {
    label: 'Research',
    items: [
      { to: '/analysis', label: 'Time Series Analysis', icon: Activity },
      { to: '/models', label: 'Model Comparison', icon: Scale },
      { to: '/diagnostics', label: 'Model Diagnostics', icon: Stethoscope },
    ],
  },
  {
    label: 'Project',
    items: [{ to: '/methodology', label: 'Methodology', icon: BookOpen }],
  },
]

export function crumbFor(pathname: string): string[] {
  for (const group of NAV_GROUPS) {
    const item = group.items.find((entry) => (entry.end ? pathname === entry.to : pathname.startsWith(entry.to)))
    if (item) return [group.label, item.label]
  }
  return ['CloudCast', 'Not found']
}
