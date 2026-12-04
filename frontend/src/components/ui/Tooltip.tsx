import * as Tooltip from '@radix-ui/react-tooltip'
import type { ReactNode } from 'react'

import styles from './Tooltip.module.css'

type HintProps = {
  content: string
  children: ReactNode
}

export function Hint({ content, children }: HintProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className={styles.content} sideOffset={6}>
          {content}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
