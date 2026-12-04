import type { KeyboardEvent } from 'react'

import styles from './SegmentedControl.module.css'

type Option = { value: string; label: string }

type SegmentedControlProps = {
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
}

export function SegmentedControl({ label, value, options, onChange }: SegmentedControlProps) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = options.findIndex((option) => option.value === value)
    if (index < 0) return
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? options[(index + 1) % options.length]
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? options[(index - 1 + options.length) % options.length]
          : null
    if (!next) return
    event.preventDefault()
    onChange(next.value)
  }

  return (
    <div role="radiogroup" aria-label={label} className={styles.group} onKeyDown={onKeyDown}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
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
