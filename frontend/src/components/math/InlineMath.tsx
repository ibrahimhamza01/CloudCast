import { useMemo } from 'react'
import 'katex/dist/katex.min.css'

import styles from './Math.module.css'
import { renderMath } from './renderMath.ts'

type InlineMathProps = {
  tex: string
}

export function InlineMath({ tex }: InlineMathProps) {
  const markup = useMemo(() => {
    try {
      return renderMath(tex, false)
    } catch {
      return null
    }
  }, [tex])

  if (!markup) {
    return <span className={styles.failed} role="alert">This expression could not be rendered.</span>
  }

  return <span className={styles.inline} dangerouslySetInnerHTML={{ __html: markup }} />
}
