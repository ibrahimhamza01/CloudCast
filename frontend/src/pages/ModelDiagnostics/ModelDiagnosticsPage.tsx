import { useState } from 'react'

import { ResearchHeader } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { TabPanel, Tabs, type TabItem } from '../../components/ui/Tabs.tsx'
import { useDocumentTitle } from '../../hooks/useDocumentTitle.ts'
import { BoxJenkinsTab } from './BoxJenkinsTab.tsx'
import { EstimationTab } from './EstimationTab.tsx'
import { ParametersTab } from './ParametersTab.tsx'
import { ResidualsTab } from './ResidualsTab.tsx'

type Tab = 'parameters' | 'residuals' | 'estimation' | 'box-jenkins'

const TABS: Array<TabItem<Tab> & { note: string }> = [
  {
    id: 'parameters',
    label: 'Parameters',
    note: 'The selected model’s coefficients, how precisely they are estimated, and how the two estimation windows differ.',
  },
  {
    id: 'residuals',
    label: 'Residuals',
    note: 'What the models leave unexplained: whether errors are independent, unbiased, and stable, and whether any terms cancel.',
  },
  {
    id: 'estimation',
    label: 'Estimation',
    note: 'How the coefficients were found: the optimizer, its convergence, and whether different starting points agree.',
  },
  {
    id: 'box-jenkins',
    label: 'Box–Jenkins',
    note: 'A transfer-function model that uses conversation requests as an input, and why it was not chosen.',
  },
]

export default function ModelDiagnosticsPage() {
  useDocumentTitle('Model diagnostics')
  const [tab, setTab] = useState<Tab>('parameters')
  const active = TABS.find((item) => item.id === tab) ?? TABS[0]

  return (
    <div className={styles.page}>
      <ResearchHeader
        title="Model diagnostics"
        lede="Checks on whether the fitted models behave as their assumptions require. A model can forecast reasonably and still fail some of these checks; where it does, the results are shown rather than hidden. Everything here is read from saved research outputs, and nothing is re-estimated."
        facts={[
          { label: 'Selected model', value: 'SARIMA(0,1,1)(1,0,0)[1440]' },
          { label: 'Estimation', value: 'Conditional least squares, Levenberg–Marquardt' },
          { label: 'Fitting windows', value: 'Days 1–3 (validation), Days 1–4 (operational)' },
          { label: 'Residual whiteness', value: 'Rejected for the selected model' },
        ]}
      />
      <Tabs idPrefix="diagnostics" label="Diagnostic topics" items={TABS} value={tab} onChange={setTab} />
      <p className={styles.modeNote}>{active.note}</p>
      <TabPanel idPrefix="diagnostics" value={tab}>
        {tab === 'parameters' ? <ParametersTab /> : null}
        {tab === 'residuals' ? <ResidualsTab /> : null}
        {tab === 'estimation' ? <EstimationTab /> : null}
        {tab === 'box-jenkins' ? <BoxJenkinsTab /> : null}
      </TabPanel>
    </div>
  )
}
