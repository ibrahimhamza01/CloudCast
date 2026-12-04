import { Outlet } from 'react-router-dom'

import { Header } from './Header.tsx'
import styles from './AppLayout.module.css'

export function AppLayout() {
  return (
    <div className={styles.shell}>
      <a className={styles.skip} href="#content">
        Skip to content
      </a>
      <Header />
      <main id="content" className={styles.content}>
        <div className={styles.frame}>
          <Outlet />
        </div>
      </main>
    </div>
  )
}
