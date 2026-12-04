import type { SelectHTMLAttributes } from 'react'

import styles from './Select.module.css'

type Option = { value: string; label: string }

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label: string
  options: Option[]
}

export function Select({ label, options, id, ...props }: SelectProps) {
  const selectId = id ?? label.replaceAll(' ', '-').toLowerCase()
  return (
    <label className={styles.field} htmlFor={selectId}>
      <span>{label}</span>
      <select id={selectId} {...props}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}
