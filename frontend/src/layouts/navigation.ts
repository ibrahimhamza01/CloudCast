export type NavItem = {
  to: string
  label: string
  end?: boolean
}

export const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Home', end: true },
      { to: '/forecast', label: 'Forecast' },
      { to: '/data', label: 'Explore Data' },
    ],
  },
  {
    label: 'Research',
    items: [
      { to: '/analysis', label: 'Statistical Analysis' },
      { to: '/models', label: 'Model Performance' },
      { to: '/diagnostics', label: 'Model Diagnostics' },
    ],
  },
  {
    label: 'Project',
    items: [{ to: '/methodology', label: 'About the Research' }],
  },
]
