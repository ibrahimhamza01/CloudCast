import { BlockMath } from '../../components/math/BlockMath.tsx'
import { InlineMath } from '../../components/math/InlineMath.tsx'
import { workloadIdentities } from '../../components/math/expressions.ts'
import { VARIABLES, serviceName } from './variables.ts'
import styles from './DataExplorer.module.css'

export function DataDictionary() {
  return (
    <div className={styles.dictionary}>
      <div className={styles.dictionaryIntro}>
        <dl className={styles.facts}>
          <div>
            <dt>Request count</dt>
            <dd>How many inference requests arrived during the minute.</dd>
          </div>
          <div>
            <dt>Context tokens</dt>
            <dd>The input sent with those requests: prompts and any earlier conversation or code supplied as context.</dd>
          </div>
          <div>
            <dt>Generated tokens</dt>
            <dd>The output the model produced for those requests. Total generated tokens is the series CloudCast forecasts.</dd>
          </div>
          <div>
            <dt>Total tokens</dt>
            <dd>Context plus generated tokens across both services. It is not recorded per service.</dd>
          </div>
        </dl>
        <div>
          <p className={styles.noteFlush}>
            Each minute, the all-services columns are exact sums of the service columns. For minute <InlineMath tex="t" />, with <InlineMath tex="R" /> requests, <InlineMath tex="C" /> context tokens, <InlineMath tex="G" /> generated tokens, and <InlineMath tex="T" /> total tokens:
          </p>
          <BlockMath tex={workloadIdentities} />
          <p className={styles.noteFlush}>
            Requests are assigned to the UTC minute in which they arrived, and their tokens are counted in that same minute.
          </p>
        </div>
      </div>
      <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Data dictionary, scrollable">
        <table className={styles.table}>
          <caption className="srOnly">Variables in the processed one-minute dataset</caption>
          <thead>
            <tr>
              <th scope="col">Column</th>
              <th scope="col">Name</th>
              <th scope="col">Description</th>
              <th scope="col">Unit</th>
              <th scope="col">Service</th>
              <th scope="col">Aggregate</th>
              <th scope="col">Forecast target</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code className={styles.identifier}>minute</code></td>
              <td>Timestamp</td>
              <td className={styles.wrap}>Start of the one-minute interval, in UTC.</td>
              <td>UTC minute</td>
              <td>—</td>
              <td>—</td>
              <td>—</td>
            </tr>
            {VARIABLES.map((item) => (
              <tr key={item.id}>
                <td><code className={styles.identifier}>{item.id}</code></td>
                <td>{item.label}</td>
                <td className={styles.wrap}>{item.description}</td>
                <td>{item.unit}</td>
                <td>{serviceName(item.service)}</td>
                <td>{item.aggregate ? 'Yes' : 'No'}</td>
                <td>{item.target ? 'Yes, dependent variable' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
