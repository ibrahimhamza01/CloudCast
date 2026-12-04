import * as Dialog from '@radix-ui/react-dialog'
import { Menu, X } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'

import { IconButton } from '../components/ui/IconButton.tsx'
import { crumbFor } from './navigation.ts'
import { SidebarBody } from './Sidebar.tsx'
import styles from './Header.module.css'

export function Header() {
  const { pathname } = useLocation()
  const crumbs = crumbFor(pathname)
  const [open, setOpen] = useState(false)

  return (
    <header className={styles.header}>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>
          <span className={styles.menu}>
            <IconButton label="Open navigation">
              <Menu size={16} strokeWidth={1.75} />
            </IconButton>
          </span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className={styles.overlay} />
          <Dialog.Content className={styles.drawer} aria-describedby={undefined}>
            <Dialog.Title className="srOnly">Navigation</Dialog.Title>
            <Dialog.Close asChild>
              <span className={styles.close}>
                <IconButton label="Close navigation">
                  <X size={16} strokeWidth={1.75} />
                </IconButton>
              </span>
            </Dialog.Close>
            <SidebarBody onNavigate={() => setOpen(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <nav className={styles.crumbs} aria-label="Breadcrumb">
        <ol>
          {crumbs.map((crumb, index) => (
            <li key={crumb}>
              {index === crumbs.length - 1 ? <span aria-current="page">{crumb}</span> : crumb}
            </li>
          ))}
        </ol>
      </nav>
    </header>
  )
}
