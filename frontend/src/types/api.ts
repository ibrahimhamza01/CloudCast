export type IsoTimestamp = string

export type PartitionWindow = {
  role: string
  start_index: number
  end_index: number
  observations: number
  start: IsoTimestamp
  end: IsoTimestamp
}

export type DatasetPartitions = {
  estimation_validation_test: {
    initial_estimation: PartitionWindow
    validation: PartitionWindow
    test: PartitionWindow
    final_training_refit: PartitionWindow
  }
  chronological_80_20: {
    training: PartitionWindow
    test: PartitionWindow
  }
}

export type Composition = {
  code_generated_tokens_sum: number
  conversation_generated_tokens_sum: number
  total_generated_tokens_sum: number
  code_share: number
  conversation_share: number
  unit: string
}

export type DatasetResponse = {
  source: string
  sampling_interval: string
  timezone: string
  observation_count: number
  range: { start: IsoTimestamp; end: IsoTimestamp }
  variables: Array<{ name: string; unit: string; role: string }>
  partitions: DatasetPartitions
  quality: {
    observations: number
    missing_values: number
    duplicate_timestamps: number
    nonfinite_values: number
    negative_values: number
    uniform_one_minute: boolean
    chronological: boolean
    aggregate_identities_hold: boolean
    content_sha256: string
    metadata_sha256_matches?: boolean
  }
  target: {
    name: string
    unit: string
    mean: number
    peak: number
    peak_at: IsoTimestamp
  }
  composition: Composition
}

export type ReferenceComparison = {
  mode: string
  horizon: number
  n: number | null
  baseline: string
  baseline_rmse: number
  sarima_rmse: number
  improvement_percent: number
  source: string
}

export type OverviewResponse = {
  observation_count: number
  period: { start: IsoTimestamp; end: IsoTimestamp }
  mean_generated_tokens: number
  peak_generated_tokens: number
  peak_at: IsoTimestamp
  unit: string
  composition: Composition
  partitions: DatasetPartitions
  selection: {
    model: string
    scale: string
    criterion: string
    selection_horizon: number
    primary_validation_rmse: number
    validation_baseline: string
    validation_baseline_rmse: number
    validation_improvement_percent: number
    source: string
  } | null
  test_performance: {
    primary_horizon: number
    primary_test_rmse: number | null
    reference_baseline: string | null
    reference_baseline_rmse: number | null
    improvement_percent: number | null
    reference_comparisons: ReferenceComparison[]
    sources: string[]
  } | null
  whiteness: {
    model: string
    scale: string
    variant: string
    whiteness_rejected: boolean
    threshold: number
    tests: Array<{ series: string; lag: number; Q_p: number; LB_p: number }>
    source: string
  } | null
  published_evaluation_horizons: number[]
  limitations: string[]
  research_notes: string[]
  unavailable: string[]
  live_telemetry: boolean
}

export type WorkloadColumn =
  | 'total_generated_tokens'
  | 'conversation_generated_tokens'
  | 'code_generated_tokens'

export type SeriesPoint = {
  minute: IsoTimestamp
  total_generated_tokens: number
  conversation_generated_tokens: number
  code_generated_tokens: number
}

export type SeriesResponse = {
  timezone: string
  sampling_interval: string
  columns: string[]
  units: Record<string, string>
  range: { start: IsoTimestamp | null; end: IsoTimestamp | null }
  resolution: {
    method: string
    purpose: string
    observations_available: number
    observations_returned: number
    stride: number
  }
  observations: SeriesPoint[]
}

export type ParameterSet = {
  name: string
  coefficients: { theta1: number; Phi1: number }
  fit_through: IsoTimestamp
  legal_origins: { start: IsoTimestamp; end: IsoTimestamp; rule: string }
  source: string
  target_window?: { start: IsoTimestamp; end: IsoTimestamp }
  conditional_innovation_variance_note?: string
}

export type ForecastStateResponse = {
  model: string
  family: string
  scale: string
  unit: string
  seasonal_period: number
  prediction_intervals_available: boolean
  live_telemetry: boolean
  supported_horizons: { minimum: number; maximum: number }
  published_evaluation_horizons: number[]
  error_convention: string
  single_origin_path_is_not_a_rolling_backtest: boolean
  specification: {
    p: number
    d: number
    q: number
    P: number
    D: number
    Q: number
    s: number
  }
  equation: {
    difference: string
    level_forecast: string
    innovations: string
  }
  drift: boolean
  clipping: boolean
  log_bias_correction: boolean
  parameter_sets: {
    operational: ParameterSet
    validation: ParameterSet
  }
}

export type ReplayPoint = {
  origin: IsoTimestamp
  target: IsoTimestamp
  lead: number
  actual: number | null
  prediction: number
  error: number | null
}

export type ReplayResponse = {
  design: string
  single_origin_path: boolean
  live_telemetry: boolean
  split: string
  protocol: string
  horizon: number
  model: string
  scale: string
  n: number
  error_convention: string
  source: string
  points: ReplayPoint[]
}

export type ReadinessResponse = {
  ready: boolean
  problems: string[]
}

export type ForecastPoint = {
  lead: number
  target: IsoTimestamp
  prediction: number
  actual: number | null
  error: number | null
}

export type ForecastResponse = {
  model: string
  scale: string
  unit: string
  origin: IsoTimestamp
  horizon: number
  fit_through: IsoTimestamp
  parameter_set: string
  coefficients: { theta1: number; Phi1: number }
  seasonal_period: number
  published_evaluation_horizon: boolean
  actual_availability: {
    status: string
    observed_targets: number
    unobserved_targets: number
  }
  forecast_label: string
  single_origin_path: boolean
  rolling_backtest: boolean
  live_telemetry: boolean
  error_convention: string
  points: ForecastPoint[]
}

export type PublishedForecastResponse = ForecastResponse & {
  source: string
  predictions_recomputed: boolean
}

export type ComparisonMetrics = {
  MAE: number | null
  MSE: number | null
  RMSE: number | null
  sMAPE: number | null
  Bias: number | null
  error_variance: number | null
  negative_predictions: number | null
}

export type ComparisonRow = {
  model: string
  display_name: string
  family: string
  scale: string
  scale_inferred: boolean
  split: string
  protocol: string
  horizon: number
  n: number | null
  metrics: ComparisonMetrics
  selected: boolean
  source: string
  details: Record<string, unknown>
}

export type ComparisonResponse = {
  protocol: string
  horizon: number
  ranked: boolean
  selection_horizon: number
  selection_model: string
  selection_scale: string
  note: string
  unavailable_sources: string[]
  rows: ComparisonRow[]
}

export type ReplayCatalogOption = {
  split: 'test' | 'validation'
  protocol: string
  horizon: number
  model: string
  scale: string
  n: number
  selected: boolean
}

export type ReplayCatalogResponse = {
  design: string
  live_telemetry: boolean
  fixed_origin_included: boolean
  options: ReplayCatalogOption[]
}
