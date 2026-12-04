import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { Button, type ButtonVariant } from './Button.tsx'
import styles from './Button.module.css'

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  variant?: ButtonVariant
  children: ReactNode
}

export function IconButton({ label, children, className, variant = 'secondary', ...props }: IconButtonProps) {
  return (
    <Button aria-label={label} variant={variant} className={[styles.icon, className].filter(Boolean).join(' ')} {...props}>
      {children}
    </Button>
  )
}
