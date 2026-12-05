import { useEffect, useState, type KeyboardEvent } from 'react'

import { DisclosureGroup } from '../../components/ui/Disclosure.tsx'
import { queryClient } from '../../services/queryClient.ts'
import type { ForecastResponse } from '../../types/api.ts'
import { GenerateForecast } from './GenerateForecast.tsx'
import { HistoricalReplay } from './HistoricalReplay.tsx'
import { ModelDetails, type ModelView } from './ModelDetails.tsx'
import { RollingBacktest } from './RollingBacktest.tsx'
import { DEFAULT_EVALUATION, type EvaluationChoice, type ParameterSetName } from './forecastLogic.ts'
import styles from './ForecastLab.module.css'

type Mode = 'generate' | 'backtest' | 'replay'

const MODES: Array<{ id: Mode; label: string; note: string }> = [
  {
    id: 'generate',
    label: 'Generate Forecast',
    note: 'Run the fitted model from one historical starting point and look ahead by as many minutes as you choose.',
  },
  {
    id: 'backtest',
    label: 'Rolling Backtest',
    note: 'Each point is a separate historical forecast, scored against the demand recorded later. This is the study’s rolling evaluation, not one path from a single starting point.',
  },
  {
    id: 'replay',
    label: 'Historical Replay',
    note: 'Play a recorded day. A forecast appears at its starting point, and the recorded outcome appears only when that minute arrives.',
  },
]

export default function ForecastLabPage() {
  const [mode, setMode] = useState<Mode>('generate')
  const [activeSet, setActiveSet] = useState<ParameterSetName>('operational')
  const [backtestChoice, setBacktestChoice] = useState<EvaluationChoice>(DEFAULT_EVALUATION)
  const [replayChoice, setReplayChoice] = useState<EvaluationChoice>(DEFAULT_EVALUATION)
  const active = MODES.find((item) => item.id === mode) ?? MODES[0]
  const view: ModelView = mode === 'generate'
    ? { kind: 'generate', parameterSet: activeSet }
    : mode === 'backtest'
      ? { kind: 'backtest', choice: backtestChoice }
      : { kind: 'replay', choice: replayChoice }

  useEffect(() => {
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated') return
      const [scope, kind] = event.query.queryKey
      if (scope !== 'forecast' || kind !== 'run') return
      const data = event.query.state.data as ForecastResponse | undefined
      if (data?.parameter_set === 'operational' || data?.parameter_set === 'validation') {
        setActiveSet(data.parameter_set)
      }
    })
  }, [])

  useEffect(() => {
    const previous = document.title
    document.title = 'Forecast workload · CloudCast'
    return () => {
      document.title = previous
    }
  }, [])

  useEffect(() => {
    const id = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 50)
    return () => window.clearTimeout(id)
  }, [mode])

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const current = MODES.findIndex((item) => item.id === mode)
    const nextIndex =
      event.key === 'ArrowRight'
        ? (current + 1) % MODES.length
        : event.key === 'ArrowLeft'
          ? (current - 1 + MODES.length) % MODES.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? MODES.length - 1
              : -1
    if (nextIndex < 0) return
    event.preventDefault()
    const next = MODES[nextIndex].id
    setMode(next)
    document.getElementById(`forecast-tab-${next}`)?.focus()
  }

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <h1>Forecast workload</h1>
        <p className={styles.lede}>
          Choose a starting minute in the historical trace and estimate generated tokens per minute for the minutes that follow. Forecasts use a statistical model that has already been fitted. The data are the May 2024 Azure inference trace, not a live connection to Azure.
        </p>
      </header>
      <div className={styles.tabs} role="tablist" aria-label="Forecasting modes" onKeyDown={onTabKey}>
        {MODES.map((item) => {
          const selected = item.id === mode
          return (
            <button
              key={item.id}
              id={`forecast-tab-${item.id}`}
              type="button"
              role="tab"
              className={styles.tab}
              aria-selected={selected}
              aria-controls={`forecast-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          )
        })}
      </div>
      <p className={styles.modeNote}>{active.note}</p>
      <div
        id="forecast-panel-generate"
        role="tabpanel"
        aria-labelledby="forecast-tab-generate"
        hidden={mode !== 'generate'}
        className={styles.panel}
      >
        <GenerateForecast />
      </div>
      {mode === 'backtest' ? (
        <div id="forecast-panel-backtest" role="tabpanel" aria-labelledby="forecast-tab-backtest" className={styles.panel}>
          <RollingBacktest choice={backtestChoice} onChoice={setBacktestChoice} />
        </div>
      ) : null}
      {mode === 'replay' ? (
        <div id="forecast-panel-replay" role="tabpanel" aria-labelledby="forecast-tab-replay" className={styles.panel}>
          <HistoricalReplay choice={replayChoice} onChoice={setReplayChoice} />
        </div>
      ) : null}
      <DisclosureGroup>
        <ModelDetails view={view} />
      </DisclosureGroup>
    </div>
  )
}
