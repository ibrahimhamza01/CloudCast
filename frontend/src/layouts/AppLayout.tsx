import { Outlet } from 'react-router-dom'

import { Header } from './Header.tsx'
import { Sidebar } from './Sidebar.tsx'
import styles from './AppLayout.module.css'

export function AppLayout() {
  return (
    <div className={styles.shell}>
      <a className={styles.skip} href="#content">
        Skip to content
      </a>
      <Sidebar />
      <div className={styles.main}>
        <Header />
        <main id="content" className={styles.content}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}
