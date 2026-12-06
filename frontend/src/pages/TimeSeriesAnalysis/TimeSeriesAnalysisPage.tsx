import { useState } from 'react'

import { ResearchHeader } from '../../components/research/Section.tsx'
import styles from '../../components/research/Research.module.css'
import { TabPanel, Tabs, type TabItem } from '../../components/ui/Tabs.tsx'
import { useDocumentTitle } from '../../hooks/useDocumentTitle.ts'
import { DecompositionTab } from './DecompositionTab.tsx'
import { FeaturesTab } from './FeaturesTab.tsx'
import { IdentificationTab } from './IdentificationTab.tsx'
import { StationarityTab } from './StationarityTab.tsx'

type Tab = 'stationarity' | 'decomposition' | 'features' | 'identification'

const TABS: Array<TabItem<Tab> & { note: string }> = [
  {
    id: 'stationarity',
    label: 'Stationarity',
    note: 'Whether the series has a stable mean and variance, and which transformation makes it so.',
  },
  {
    id: 'decomposition',
    label: 'Decomposition',
    note: 'How the series separates into a slow trend, a repeating daily pattern, and what remains.',
  },
  {
    id: 'features',
    label: 'Feature Selection',
    note: 'Which observed variables carry information for regression forecasts, and which are redundant.',
  },
  {
    id: 'identification',
    label: 'Order Identification',
    note: 'The autocorrelation evidence used to propose candidate ARIMA and seasonal model orders.',
  },
]

export default function TimeSeriesAnalysisPage() {
  useDocumentTitle('Statistical analysis')
  const [tab, setTab] = useState<Tab>('stationarity')
  const active = TABS.find((item) => item.id === tab) ?? TABS[0]

  return (
    <div className={styles.page}>
      <ResearchHeader
        title="Statistical analysis"
        lede="The statistical evidence behind the forecasting models: how the generated-token series behaves over time, which transformation stabilizes it, which variables are informative, and which model orders the autocorrelations suggest. Every figure and table is read from the saved research outputs."
        facts={[
          { label: 'Series', value: 'Total generated tokens per minute' },
          { label: 'Period', value: '12–16 May 2024, UTC' },
          { label: 'Daily seasonal period', value: '1,440 minutes' },
          { label: 'Samples used', value: 'Days 1–4 or Days 1–3, stated per test' },
        ]}
      />
      <Tabs idPrefix="analysis" label="Analysis topics" items={TABS} value={tab} onChange={setTab} />
      <p className={styles.modeNote}>{active.note}</p>
      <TabPanel idPrefix="analysis" value={tab}>
        {tab === 'stationarity' ? <StationarityTab /> : null}
        {tab === 'decomposition' ? <DecompositionTab /> : null}
        {tab === 'features' ? <FeaturesTab /> : null}
        {tab === 'identification' ? <IdentificationTab /> : null}
      </TabPanel>
    </div>
  )
}
