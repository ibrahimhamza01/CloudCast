import { Download, Hand, RotateCcw, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '../ui/Button.tsx'
import styles from './ChartTools.module.css'

export type DragMode = 'zoom' | 'pan'

export function ChartTools({
  dragmode,
  onDragmode,
  onReset,
  onExport,
  exportDisabled,
}: {
  dragmode: DragMode
  onDragmode: (mode: DragMode) => void
  onReset: () => void
  onExport: () => void
  exportDisabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const menu = rootRef.current?.querySelector<HTMLElement>('[role="menu"] button')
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
    <div className={styles.tools} ref={rootRef}>
      <Button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Tools
      </Button>
      {open ? (
        <div role="menu" className={styles.toolsMenu} aria-label="Chart tools">
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dragmode === 'zoom'}
            onClick={() => {
              onDragmode('zoom')
              setOpen(false)
            }}
          >
            <ZoomIn size={15} strokeWidth={1.75} aria-hidden="true" />
            Zoom
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dragmode === 'pan'}
            onClick={() => {
              onDragmode('pan')
              setOpen(false)
            }}
          >
            <Hand size={15} strokeWidth={1.75} aria-hidden="true" />
            Pan
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onReset()
              setOpen(false)
            }}
          >
            <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />
            Reset view
          </button>
          <button type="button" role="menuitem" onClick={() => { onExport(); setOpen(false) }} disabled={exportDisabled}>
            <Download size={15} strokeWidth={1.75} aria-hidden="true" />
            Export CSV
          </button>
        </div>
      ) : null}
    </div>
  )
}
