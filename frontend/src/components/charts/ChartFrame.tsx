import { Component, type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'

import { ErrorState } from '../ui/ErrorState.tsx'
import { IconButton } from '../ui/IconButton.tsx'
import styles from './ChartFrame.module.css'

type ChartFrameProps = {
  toolbar?: ReactNode
  children: ReactNode
  height?: number
}

export function ChartFrame({ toolbar, children, height }: ChartFrameProps) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    const onChange = () => {
      setExpanded(document.fullscreenElement === frameRef.current)
      window.dispatchEvent(new Event('resize'))
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  async function toggleFullscreen() {
    const node = frameRef.current
    if (!node) return
    if (document.fullscreenElement === node) await document.exitFullscreen()
    else await node.requestFullscreen()
  }

  return (
    <div
      ref={frameRef}
      className={styles.frame}
      style={height ? ({ '--plot-height': `${height}px` } as CSSProperties) : undefined}
    >
      <div className={styles.toolbar}>
        <div className={styles.controls}>{toolbar}</div>
        <IconButton label={expanded ? 'Exit fullscreen' : 'Enter fullscreen'} onClick={() => void toggleFullscreen().catch(() => undefined)}>
          {expanded ? <Minimize2 size={16} strokeWidth={1.75} /> : <Maximize2 size={16} strokeWidth={1.75} />}
        </IconButton>
      </div>
      <div className={styles.plot}>{children}</div>
    </div>
  )
}

type BoundaryProps = { children: ReactNode }
type BoundaryState = { failed: boolean }

export class ChartErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return (
        <ErrorState
          title="The chart could not be drawn"
          message="Reload the page if the figure fails again after the data has loaded."
        />
      )
    }
    return this.props.children
  }
}
