import * as Dialog from '@radix-ui/react-dialog'
import { Menu, Monitor, Moon, Sun, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Mark } from '../components/common/Mark.tsx'
import { IconButton } from '../components/ui/IconButton.tsx'
import { SegmentedControl } from '../components/ui/SegmentedControl.tsx'
import { useTheme, type Appearance } from '../hooks/useTheme.tsx'
import { PrimaryNav } from './PrimaryNav.tsx'
import styles from './Header.module.css'

const APPEARANCE: Array<{ value: Appearance; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

function Brand() {
  return (
    <Link to="/" className={styles.brand}>
      <Mark />
      <span>CloudCast</span>
    </Link>
  )
}

function AppearanceMenu() {
  const { appearance, setAppearance } = useTheme()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const current = APPEARANCE.find((option) => option.value === appearance) ?? APPEARANCE[0]
  const Icon = appearance === 'dark' ? Moon : appearance === 'system' ? Monitor : Sun

  useEffect(() => {
    if (!open) return
    const menu = rootRef.current?.querySelector<HTMLElement>('[role="menu"] [role="menuitemradio"]')
    menu?.focus()
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className={styles.appearance} ref={rootRef}>
      <IconButton
        label={`Appearance, ${current.label}`}
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon size={16} strokeWidth={1.75} />
      </IconButton>
      {open ? (
        <div id={menuId} role="menu" aria-label="Appearance" className={styles.menu}>
          {APPEARANCE.map((option) => {
            const selected = option.value === appearance
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  setAppearance(option.value)
                  setOpen(false)
                }}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

function DrawerAppearance() {
  const { appearance, setAppearance } = useTheme()
  return (
    <SegmentedControl
      label="Appearance"
      value={appearance}
      onChange={(value) => setAppearance(value as Appearance)}
      options={APPEARANCE}
    />
  )
}

export function Header() {
  const [open, setOpen] = useState(false)

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger asChild>
            <span className={styles.menuButton}>
              <IconButton label="Open navigation" variant="ghost">
                <Menu size={16} strokeWidth={1.75} />
              </IconButton>
            </span>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className={styles.overlay} />
            <Dialog.Content className={styles.drawer} aria-describedby={undefined}>
              <div className={styles.drawerTop}>
                <Dialog.Title className={styles.drawerTitle}>
                  <Brand />
                </Dialog.Title>
                <Dialog.Close asChild>
                  <IconButton label="Close navigation" variant="ghost">
                    <X size={16} strokeWidth={1.75} />
                  </IconButton>
                </Dialog.Close>
              </div>
              <PrimaryNav variant="drawer" onNavigate={() => setOpen(false)} />
              <div className={styles.drawerFoot}>
                <DrawerAppearance />
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Brand />
        <div className={styles.navSlot}>
          <PrimaryNav variant="bar" />
        </div>
        <div className={styles.desktopAppearance}>
          <AppearanceMenu />
        </div>
      </div>
    </header>
  )
}
