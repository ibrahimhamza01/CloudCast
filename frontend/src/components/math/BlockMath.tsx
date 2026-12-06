import { useMemo } from 'react'
import 'katex/dist/katex.min.css'

import styles from './Math.module.css'
import { renderMath } from './renderMath.ts'

type BlockMathProps = {
  tex: string
}

export function BlockMath({ tex }: BlockMathProps) {
  const markup = useMemo(() => {
    try {
      return renderMath(tex, true)
    } catch {
      return null
    }
  }, [tex])

  if (!markup) {
    return <p className={styles.failed} role="alert">This equation could not be rendered.</p>
  }

  return (
    <div className={styles.block}>
      <div className={styles.scroll} dangerouslySetInnerHTML={{ __html: markup }} />
    </div>
  )
}
