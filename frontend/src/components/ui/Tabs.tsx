import { useEffect, type KeyboardEvent, type ReactNode } from 'react'

import styles from './Tabs.module.css'

export type TabItem<T extends string> = { id: T; label: string }

type TabsProps<T extends string> = {
  idPrefix: string
  label: string
  items: Array<TabItem<T>>
  value: T
  onChange: (value: T) => void
}

export function Tabs<T extends string>({ idPrefix, label, items, value, onChange }: TabsProps<T>) {
  useEffect(() => {
    const button = document.getElementById(`${idPrefix}-tab-${value}`)
    const strip = button?.parentElement
    if (button && strip) {
      const left = button.offsetLeft - strip.offsetLeft
      if (left < strip.scrollLeft) strip.scrollLeft = left
      else if (left + button.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = left + button.offsetWidth - strip.clientWidth
    }
    // Plotly measures its container on resize; hidden panels have no size.
    const id = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 50)
    return () => window.clearTimeout(id)
  }, [idPrefix, value])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = items.findIndex((item) => item.id === value)
    const nextIndex =
      event.key === 'ArrowRight'
        ? (current + 1) % items.length
        : event.key === 'ArrowLeft'
          ? (current - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : -1
    if (nextIndex < 0) return
    event.preventDefault()
    const next = items[nextIndex].id
    onChange(next)
    document.getElementById(`${idPrefix}-tab-${next}`)?.focus()
  }

  return (
    <div className={styles.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((item) => {
        const selected = item.id === value
        return (
          <button
            key={item.id}
            id={`${idPrefix}-tab-${item.id}`}
            type="button"
            role="tab"
            className={styles.tab}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

export function TabPanel({ idPrefix, value, children }: { idPrefix: string; value: string; children: ReactNode }) {
  return (
    <div id={`${idPrefix}-panel-${value}`} role="tabpanel" aria-labelledby={`${idPrefix}-tab-${value}`} className={styles.panel}>
      {children}
    </div>
  )
}
