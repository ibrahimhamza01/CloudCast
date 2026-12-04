import type { Composition } from '../../types/api.ts'
import { formatShare, formatTokens } from '../../utils/format.ts'
import styles from './Overview.module.css'

export function CompositionBar({ composition }: { composition: Composition }) {
  return (
    <div>
      <div className={styles.composition} aria-hidden="true">
        <span style={{ width: `${composition.conversation_share * 100}%` }} />
        <span style={{ width: `${composition.code_share * 100}%` }} />
      </div>
      <dl className={styles.compositionList}>
        <div>
          <dt>Conversation</dt>
          <dd>
            {formatShare(composition.conversation_share)}
            <span>
              {formatTokens(composition.conversation_generated_tokens_sum)} {composition.unit}
            </span>
          </dd>
        </div>
        <div>
          <dt>Code completion</dt>
          <dd>
            {formatShare(composition.code_share)}
            <span>
              {formatTokens(composition.code_generated_tokens_sum)} {composition.unit}
            </span>
          </dd>
        </div>
      </dl>
    </div>
  )
}
