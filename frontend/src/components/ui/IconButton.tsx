import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { Button } from './Button.tsx'
import styles from './Button.module.css'

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  children: ReactNode
}

export function IconButton({ label, children, className, ...props }: IconButtonProps) {
  return (
    <Button aria-label={label} className={[styles.icon, className].filter(Boolean).join(' ')} {...props}>
      {children}
    </Button>
  )
}
