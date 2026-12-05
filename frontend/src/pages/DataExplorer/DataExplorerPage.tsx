import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'

import { Disclosure, DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { ErrorState } from '../../components/ui/ErrorState.tsx'
import { LoadingState } from '../../components/ui/LoadingState.tsx'
import { ApiError } from '../../services/api.ts'
import { useDataset, useWorkloadRecords } from '../../services/queries.ts'
import type { DatasetResponse, WorkloadVariable } from '../../types/api.ts'
import { formatCount } from '../../utils/format.ts'
import { formatUtc } from '../../utils/time.ts'
import type { SortKey } from './aggregate.ts'
import { DailyPatternsTab, type HeatAggregation } from './DailyPatternsTab.tsx'
import { DataDictionary } from './DataDictionary.tsx'
import { DatasetQuality } from './DatasetQuality.tsx'
import { FilterBar } from './FilterBar.tsx'
import { recordsIn, type Period } from './periods.ts'
import { RecordsTab, type RecordSort, type ValueFilter } from './RecordsTab.tsx'
import { RelationshipsTab, type Pair } from './RelationshipsTab.tsx'
import { DEFAULT_COLUMNS, DEFAULT_VARIABLE } from './variables.ts'
import { WorkloadTab } from './WorkloadTab.tsx'
import styles from './DataExplorer.module.css'

type Tab = 'workload' | 'daily' | 'relationships' | 'records'

const TABS: Array<{ id: Tab; label: string; note: string }> = [
  { id: 'workload', label: 'Workload', note: 'How the selected measurement changes minute by minute over the chosen period.' },
  { id: 'daily', label: 'Daily Patterns', note: 'How the selected measurement varies with the time of day, compared across the recorded days.' },
  { id: 'relationships', label: 'Relationships', note: 'How closely the workload variables move together within the chosen period.' },
  { id: 'records', label: 'Data Records', note: 'The recorded observations themselves, ready to sort, filter, and download.' },
]

const DEFAULT_PAIR: Pair = ['conversation_request_count', 'total_generated_tokens']

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  return fallback
}

function fullPeriod(dataset: DatasetResponse): Period {
  return { id: 'full', start: dataset.range.start, end: dataset.range.end }
}

export default function DataExplorerPage() {
  const dataset = useDataset()

  useEffect(() => {
    const previous = document.title
    document.title = 'Explore data · CloudCast'
    return () => {
      document.title = previous
    }
  }, [])

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <h1>Explore inference workloads</h1>
        {dataset.data ? <Introduction dataset={dataset.data} /> : null}
      </header>
      {dataset.isPending ? <LoadingState label="Loading the dataset description" /> : null}
      {dataset.isError ? (
        <ErrorState
          title="The dataset description is unavailable"
          message={messageOf(dataset.error, 'The dataset description could not be loaded.')}
          onRetry={() => void dataset.refetch()}
        />
      ) : null}
      {dataset.data ? <Workspace dataset={dataset.data} /> : null}
    </div>
  )
}

function Introduction({ dataset }: { dataset: DatasetResponse }) {
  const source = dataset.source.includes('Azure LLM Inference Trace 2024') ? 'Microsoft Azure LLM Inference Trace 2024' : dataset.source
  return (
    <>
      <p className={styles.lede}>
        Historical one-minute observations of inference demand on two Azure language-model services, code completion and conversation. This is a fixed record from May 2024, not live telemetry. Generated tokens per minute measure how much output the models produced, a proxy for inference workload. They do not measure GPU utilization or infrastructure capacity.
      </p>
      <dl className={styles.factStrip}>
        <div>
          <dt>Source</dt>
          <dd>{source}</dd>
        </div>
        <div>
          <dt>Observation period</dt>
          <dd>
            {formatUtc(dataset.range.start, true).replace(' UTC', '')} – {formatUtc(dataset.range.end, true)}
          </dd>
        </div>
        <div>
          <dt>Recorded minutes</dt>
          <dd>{formatCount(dataset.observation_count)}</dd>
        </div>
        <div>
          <dt>Sampling interval</dt>
          <dd>{dataset.sampling_interval}, {dataset.timezone}</dd>
        </div>
        <div>
          <dt>Workload variables</dt>
          <dd>{formatCount(dataset.variables.length)}</dd>
        </div>
      </dl>
      <DisclosureGroup>
        <Disclosure title="Data dictionary">
          <DataDictionary />
        </Disclosure>
      </DisclosureGroup>
    </>
  )
}

function Workspace({ dataset }: { dataset: DatasetResponse }) {
  const records = useWorkloadRecords()
  const [tab, setTab] = useState<Tab>('workload')
  const [variable, setVariable] = useState<WorkloadVariable>(DEFAULT_VARIABLE)
  const [period, setPeriod] = useState<Period>(() => fullPeriod(dataset))
  const [compare, setCompare] = useState(false)
  const [partitions, setPartitions] = useState(false)
  const [hiddenDays, setHiddenDays] = useState<number[]>([])
  const [resolution, setResolution] = useState(15)
  const [aggregation, setAggregation] = useState<HeatAggregation>('mean')
  const [pair, setPair] = useState<Pair>(DEFAULT_PAIR)
  const [columns, setColumns] = useState<WorkloadVariable[]>(DEFAULT_COLUMNS)
  const [sort, setSort] = useState<RecordSort>({ key: 'minute' as SortKey, direction: 'ascending' })
  const [valueFilter, setValueFilter] = useState<ValueFilter | null>(null)
  const [pageSize, setPageSize] = useState(25)

  const all = records.data?.observations
  const inPeriod = useMemo(() => (all ? recordsIn(all, period) : []), [all, period])
  const active = TABS.find((item) => item.id === tab) ?? TABS[0]

  useEffect(() => {
    const button = document.getElementById(`explore-tab-${tab}`)
    const strip = button?.parentElement
    if (button && strip) {
      const left = button.offsetLeft - strip.offsetLeft
      if (left < strip.scrollLeft) strip.scrollLeft = left
      else if (left + button.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = left + button.offsetWidth - strip.clientWidth
    }
    const id = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 50)
    return () => window.clearTimeout(id)
  }, [tab])

  function reset() {
    setVariable(DEFAULT_VARIABLE)
    setPeriod(fullPeriod(dataset))
    setCompare(false)
    setValueFilter(null)
  }

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const current = TABS.findIndex((item) => item.id === tab)
    const nextIndex =
      event.key === 'ArrowRight'
        ? (current + 1) % TABS.length
        : event.key === 'ArrowLeft'
          ? (current - 1 + TABS.length) % TABS.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? TABS.length - 1
              : -1
    if (nextIndex < 0) return
    event.preventDefault()
    const next = TABS[nextIndex].id
    setTab(next)
    document.getElementById(`explore-tab-${next}`)?.focus()
  }

  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label="Data views" onKeyDown={onTabKey}>
        {TABS.map((item) => {
          const selected = item.id === tab
          return (
            <button
              key={item.id}
              id={`explore-tab-${item.id}`}
              type="button"
              role="tab"
              className={styles.tab}
              aria-selected={selected}
              aria-controls={`explore-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          )
        })}
      </div>
      <p className={styles.modeNote}>{active.note}</p>
      <FilterBar
        dataset={dataset}
        variable={variable}
        onVariable={setVariable}
        period={period}
        onPeriod={setPeriod}
        observations={all ? inPeriod.length : null}
        showVariable={tab === 'workload' || tab === 'daily'}
        showPeriod={tab !== 'daily'}
        periodNote="Daily patterns always use all recorded days. Choose which days to show below."
        onReset={reset}
      />
      <div id={`explore-panel-${tab}`} role="tabpanel" aria-labelledby={`explore-tab-${tab}`} className={styles.panel}>
        {records.isError ? (
          <ErrorState
            title="The recorded observations are unavailable"
            message={messageOf(records.error, 'The workload series could not be loaded.')}
            onRetry={() => void records.refetch()}
          />
        ) : null}
        {records.isPending ? (
          <p className={styles.notice} role="status">
            Loading all {formatCount(dataset.observation_count)} recorded minutes.
          </p>
        ) : null}
        {all ? (
          <>
            {tab === 'workload' ? (
              <WorkloadTab
                dataset={dataset}
                records={inPeriod}
                variable={variable}
                period={period}
                compare={compare}
                onCompare={setCompare}
                partitions={partitions}
                onPartitions={setPartitions}
              />
            ) : null}
            {tab === 'daily' ? (
              <DailyPatternsTab
                dataset={dataset}
                records={all}
                variable={variable}
                hiddenDays={hiddenDays}
                onHiddenDays={setHiddenDays}
                resolution={resolution}
                onResolution={setResolution}
                aggregation={aggregation}
                onAggregation={setAggregation}
              />
            ) : null}
            {tab === 'relationships' ? (
              <RelationshipsTab dataset={dataset} records={inPeriod} period={period} pair={pair} onPair={setPair} />
            ) : null}
            {tab === 'records' ? (
              <RecordsTab
                key={`${period.start}|${period.end}`}
                records={inPeriod}
                period={period}
                columns={columns}
                onColumns={setColumns}
                sort={sort}
                onSort={setSort}
                filter={valueFilter}
                onFilter={setValueFilter}
                pageSize={pageSize}
                onPageSize={setPageSize}
              />
            ) : null}
          </>
        ) : null}
      </div>
      <DisclosureGroup>
        <Disclosure title="Dataset quality">
          <DatasetQuality dataset={dataset} />
        </Disclosure>
      </DisclosureGroup>
    </>
  )
}
