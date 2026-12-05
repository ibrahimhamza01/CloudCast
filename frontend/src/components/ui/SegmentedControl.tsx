import type { KeyboardEvent } from 'react'

import styles from './SegmentedControl.module.css'

type Option = { value: string; label: string; disabled?: boolean; title?: string }

type SegmentedControlProps = {
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  describedBy?: string
}

export function SegmentedControl({ label, value, options, onChange, describedBy }: SegmentedControlProps) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = options.findIndex((option) => option.value === value)
    if (index < 0) return
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    event.preventDefault()
    for (let offset = 1; offset < options.length; offset += 1) {
      const next = options[(index + step * offset + options.length * offset) % options.length]
      if (!next.disabled) {
        onChange(next.value)
        event.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus()
        return
      }
    }
  }

  return (
    <div role="radiogroup" aria-label={label} aria-describedby={describedBy} className={styles.group} onKeyDown={onKeyDown}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            data-value={option.value}
            aria-checked={selected}
            aria-disabled={option.disabled || undefined}
            disabled={option.disabled}
            title={option.title}
            tabIndex={selected ? 0 : -1}
            className={styles.option}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
