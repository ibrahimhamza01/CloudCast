import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Appearance = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'cloudcast-appearance'

type ThemeContextValue = {
  appearance: Appearance
  setAppearance: (appearance: Appearance) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function isAppearance(value: string | null): value is Appearance {
  return value === 'light' || value === 'dark' || value === 'system'
}

function resolve(appearance: Appearance): 'light' | 'dark' {
  if (appearance === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return appearance
}

function apply(appearance: Appearance) {
  const theme = resolve(appearance)
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState<Appearance>(() => {
    const stored = localStorage.getItem(STORAGE_KEY)
    return isAppearance(stored) ? stored : 'light'
  })

  useEffect(() => {
    apply(appearance)
    localStorage.setItem(STORAGE_KEY, appearance)
  }, [appearance])

  useEffect(() => {
    if (appearance !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => apply('system')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [appearance])

  return <ThemeContext.Provider value={{ appearance, setAppearance }}>{children}</ThemeContext.Provider>
}

// The provider and hook share one context. Fast Refresh still updates the provider.
// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used within ThemeProvider')
  return value
}
