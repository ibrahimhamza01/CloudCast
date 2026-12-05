import type { WorkloadVariable } from '../../types/api.ts'

export type Service = 'all' | 'conversation' | 'code'
export type Measure = 'requests' | 'context' | 'generated' | 'total'

export type VariableInfo = {
  id: WorkloadVariable
  service: Service
  measure: Measure
  label: string
  short: string
  unit: string
  description: string
  aggregate: boolean
  target: boolean
}

export const SERVICES: Array<{ value: Service; label: string }> = [
  { value: 'all', label: 'All services' },
  { value: 'conversation', label: 'Conversation' },
  { value: 'code', label: 'Code completion' },
]

export const MEASURES: Array<{ value: Measure; label: string; unit: string }> = [
  { value: 'requests', label: 'Requests', unit: 'requests per minute' },
  { value: 'context', label: 'Context tokens', unit: 'context tokens per minute' },
  { value: 'generated', label: 'Generated tokens', unit: 'generated tokens per minute' },
  { value: 'total', label: 'Total tokens', unit: 'tokens per minute' },
]

const SERVICE_NAME: Record<Service, string> = {
  all: 'All services',
  conversation: 'Conversation',
  code: 'Code completion',
}

const MEASURE_TEXT: Record<Measure, string> = {
  requests: 'Inference requests that arrived during the minute.',
  context: 'Input tokens (prompt and context) submitted with the requests that arrived during the minute.',
  generated: 'Output tokens the model produced for the requests that arrived during the minute.',
  total: 'Context tokens plus generated tokens, across both services.',
}

function entry(id: WorkloadVariable, service: Service, measure: Measure, short: string): VariableInfo {
  const measureInfo = MEASURES.find((item) => item.value === measure)!
  const label = measure === 'total' ? 'Total tokens' : `${measureInfo.label}, ${SERVICE_NAME[service].toLowerCase()}`
  const scope = service === 'all' && measure !== 'total' ? ' Sum of the conversation and code-completion values.' : ''
  return {
    id,
    service,
    measure,
    label,
    short,
    unit: measureInfo.unit,
    description: `${MEASURE_TEXT[measure]}${scope}`,
    aggregate: service === 'all',
    target: id === 'total_generated_tokens',
  }
}

/** Ordered as in the processed dataset. */
export const VARIABLES: VariableInfo[] = [
  entry('code_request_count', 'code', 'requests', 'Code requests'),
  entry('conversation_request_count', 'conversation', 'requests', 'Conv. requests'),
  entry('code_context_tokens', 'code', 'context', 'Code context'),
  entry('conversation_context_tokens', 'conversation', 'context', 'Conv. context'),
  entry('code_generated_tokens', 'code', 'generated', 'Code generated'),
  entry('conversation_generated_tokens', 'conversation', 'generated', 'Conv. generated'),
  entry('total_request_count', 'all', 'requests', 'All requests'),
  entry('total_context_tokens', 'all', 'context', 'All context'),
  entry('total_generated_tokens', 'all', 'generated', 'All generated'),
  entry('total_tokens', 'all', 'total', 'Total tokens'),
]

/** Grouped by service, then measurement, for matrices and pickers. */
export const GROUPED_VARIABLES: VariableInfo[] = (['conversation', 'code', 'all'] as Service[]).flatMap((service) =>
  (['requests', 'context', 'generated', 'total'] as Measure[])
    .map((measure) => VARIABLES.find((item) => item.service === service && item.measure === measure))
    .filter((item): item is VariableInfo => Boolean(item)),
)

export const DEFAULT_VARIABLE: WorkloadVariable = 'total_generated_tokens'

export const DEFAULT_COLUMNS: WorkloadVariable[] = [
  'total_generated_tokens',
  'conversation_generated_tokens',
  'code_generated_tokens',
  'total_request_count',
]

export function variableInfo(id: WorkloadVariable): VariableInfo {
  return VARIABLES.find((item) => item.id === id)!
}

/** Returns null for combinations the dataset does not record. */
export function variableFor(service: Service, measure: Measure): WorkloadVariable | null {
  return VARIABLES.find((item) => item.service === service && item.measure === measure)?.id ?? null
}

export function serviceName(service: Service): string {
  return SERVICE_NAME[service]
}

/** Variables sharing the selected measurement, one per service, for comparison. */
export function serviceSiblings(id: WorkloadVariable): WorkloadVariable[] {
  const info = variableInfo(id)
  return SERVICES.map((service) => variableFor(service.value, info.measure)).filter(
    (item): item is WorkloadVariable => item !== null,
  )
}
