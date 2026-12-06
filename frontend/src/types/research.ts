export type Cell = number | string | boolean | null
export type TableRecord = Record<string, Cell>
export type Series = Array<number | null>
export type KpssRelation = 'at_most' | 'at_least' | 'interpolated' | null

export type SampleInfo = {
  label: string
  rows: number
  start: string
  end: string
  settings: { adf: string; kpss: string }
  source: string
}

export type StationarityRow = {
  key: string
  label: string
  unit?: string
  observations: number
  adf_statistic: number | null
  adf_p_value: number | null
  adf_lags: number | null
  kpss_statistic: number | null
  kpss_p_value: number | null
  kpss_p_relation: KpssRelation
  kpss_lags: number | null
}

export type AssessmentRow = StationarityRow & {
  adf_rejects_unit_root: boolean
  kpss_rejects_stationarity: boolean
}

export type IdentificationCheck = StationarityRow & {
  mean: number | null
  std: number | null
  status: string
}

export type StationarityResponse = {
  samples: { assessment: SampleInfo; identification: SampleInfo }
  kpss_table_bounds: [number, number]
  significance: number
  assessment: AssessmentRow[]
  identification: IdentificationCheck[]
  transformations: Array<{ key: string; label: string; unit: string }>
  rolling_window: number
  selected_candidate: string
}

export type StationaritySeriesResponse = {
  transformation: string
  label: string
  unit: string
  start: string
  step_seconds: number
  length: number
  assessment_rows: number
  rolling_window: number
  values: Series
  rolling_mean: Series
  rolling_variance: Series
  convention: string
}

export type DecompositionStrength = {
  method: 'additive' | 'log'
  label: string
  trend_strength: number
  seasonal_strength: number
  residual_rolling_variance_cv: number
  residual_units: string
}

export type DecompositionResponse = {
  method: 'additive' | 'log'
  unit: string
  period: number
  robust: boolean
  sample: string
  start: string
  step_seconds: number
  length: number
  components: { observed: Series; trend: Series; seasonal: Series; residual: Series }
  strengths: DecompositionStrength[]
  sources: string[]
}

export type FeaturesResponse = {
  protocol: string
  protocol_note: string
  design: string
  raw_input_column_count: number
  raw_standardized_rank: number
  vif_limit: number
  selection_rule: string
  cautions: string[]
  correlations: Array<{ horizon: number; feature: string; correlation: number }>
  identities: Array<{ identity_checked: string; max_absolute_difference: number }>
  singular_values: Array<{ index: number; singular_value: number }>
  vif_initial: Array<{ horizon: number; feature: string; VIF: number }>
  vif_elimination: Array<{ horizon: number; step: number; removed: string; VIF_before_removal: number; remaining_features: number }>
  vif_final: Array<{ horizon: number; feature: string; VIF: number }>
  pca_variance: Array<{ component: number; explained_variance_ratio: number; cumulative_variance: number }>
  pca_loadings: { features: string[]; components: string[]; values: number[][] }
  backward_elimination: Array<{ horizon: number; step: number; removed: string; p_value: number; remaining_features: number }>
  selected: Array<{ horizon: number; selected_model: string; validation_RMSE: number; n_features: number; features: string[] }>
  validation: Array<{ horizon: number; model: string; n_features: number; n_fit: number; n_validation: number; MAE: number; RMSE: number; sMAPE: number }>
}

export type Gpac = { rows: number[]; columns: number[]; values: Array<Array<number | null>> }

export type IdentificationResponse = {
  sample: { label: string; rows: number; start: string | null; end: string | null }
  gpac_self_test: string | null
  seasonal_period: number
  series: Array<{ key: string; label: string }>
  gpac: Record<string, Gpac & { label: string; status: string[][] }>
  gpac_rule: string
  gpac_stability: Array<{ series: string; j: number; k: number; two_day_GPAC: number | null; three_day_GPAC: number | null; absolute_change: number | null }>
  seasonal_lags: Array<{ series: string; label: string; lag: number; overlap_pairs: number; ACF: number; pairwise_Pearson: number }>
  candidates: Array<{ family: string; p: number; d: number; q: number; P: number; D: number; Q: number; s: number; series: string; role: string; evidence: string }>
  notes: string[]
}

export type CorrelationResponse = {
  series: string
  label: string
  n: number
  bound: number
  bound_rule: string
  seasonal_period: number
  acf: { lags: number[]; values: Series }
  pacf: { lags: number[]; values: Series }
  acf_convention: string
  pacf_convention: string
  source: string
}

export type SelectionRow = {
  scale: string
  model: string
  family: string
  horizon: number
  n: number
  RMSE: number
  MAE: number | null
  sMAPE: number | null
  Bias: number | null
  eligible: boolean
  selected: boolean
  improvement_vs_best_baseline_percent: number | null
  training_Q60_p: number | null
  validation_Q60_p: number | null
}

export type SelectionResponse = {
  criterion: string
  selected_model: string
  selected_scale: string
  primary_horizon: number
  best_baseline_by_horizon: Record<string, string>
  test_metrics_used: boolean | null
  notes: string[]
  rows: SelectionRow[]
  improvement_matrix: {
    baselines: string[]
    rows: Array<{ scale: string; model: string; RMSE: number; improvements: Record<string, number | null> }>
  }
  sources: string[]
}

export type FixedOriginResponse = {
  origin: string
  steps: number
  start: string
  step_seconds: number
  unit: string
  actual: Series
  trajectories: Array<{ model: string; label: string; values: Series; source: string }>
  lead_blocks: Array<{ first_lead: number; last_lead: number; n: number; MAE: number; RMSE: number; sMAPE: number; Bias: number }>
  lead_block_note: string
  sources: string[]
}

export type ParameterInterval = {
  parameter: string
  estimate: number
  std_error: number | null
  ci_low: number | null
  ci_high: number | null
  zero_in_ci: boolean
  reliable: boolean | null
}

export type CoefficientSet = {
  label: string
  purpose: string
  fit_through: string | null
  fit_minutes: number | null
  n_effective: number | null
  status: string | null
  error_variance: number | null
  parameters: ParameterInterval[]
  covariance: { parameters: string[]; values: Array<Array<number | null>> }
  sources: string[]
}

export type ParametersResponse = {
  model: string
  scale: string
  interval_level: number
  interval_note: string
  operational: CoefficientSet
  validation: CoefficientSet
  retained: Array<{ scale: string; model: string; selected: boolean; parameters: ParameterInterval[] }>
  retained_source: string
}

export type RetainedModel = { scale: string; model: string; selected: boolean }

export type ResidualsResponse = {
  models: RetainedModel[]
  threshold: number
  innovation_statistics: TableRecord[]
  whiteness: TableRecord[]
  error_variance_bias: TableRecord[]
  variance_ratios: TableRecord[]
  pole_zero: TableRecord[]
  simplification: TableRecord[]
  bj_input_tests: TableRecord[]
  cancellations_accepted: number | null
  notes: string[]
  sources: string[]
}

export type ResidualBlock = {
  label: string
  unit: string
  start: string | null
  end: string | null
  step_seconds: number
  values: Series
  n: number
  mean: number | null
  variance: number | null
  acf: Series
  bound: number | null
  source: string
}

export type ResidualSeriesResponse = {
  scale: string
  model: string
  training: ResidualBlock
  validation: ResidualBlock
  acf_lags: number
  acf_convention: string
}

export type EstimationResponse = {
  method: string
  fit_rows: number
  coefficient_bound: number
  notes: string[]
  fits: TableRecord[]
  estimates: TableRecord[]
  traces: Array<{ scale: string; model: string; iteration: number[]; relative_sse: Series; mu: Series; accepted: boolean[] }>
  multistart: Array<{
    scale: string
    model: string
    start: number | null
    selected: boolean
    initial: number[] | null
    estimate: number[] | null
    SSE: number | null
    status: string
    gradient: number | null
    accepted_steps: number | null
  }>
  sources: string[]
}

export type BoxJenkinsScale = {
  input_model: string
  input_AR: number[]
  input_MA: number[]
  input_mean: number
  input_std: number
  output_mean: number
  output_std: number
  training_representative: string
  training_pass: boolean
  input_fit_pass: boolean
  retained_for_comparison: string
  one_sided_output_screen_pass: boolean
  two_sided_S60_fit_p: number | null
  two_sided_S60_validation_p: number | null
  validation_input_whiteness_p: Record<string, number | null>
  retained_polynomials: number[][] | null
}

export type BoxJenkinsResponse = {
  input: string
  fit_rows: number
  validation_rows: number
  retained_model: string
  retained_scale: string
  notes: string[]
  scales: Record<string, BoxJenkinsScale>
  stationarity: TableRecord[]
  prewhitening: TableRecord[]
  input_whiteness: TableRecord[]
  ccf: Record<string, { lags: number[]; values: Series }>
  ccf_n: number
  ccf_bound: number | null
  gpac: Record<string, { G: Gpac; H: Gpac }>
  impulse_response: Record<string, { lags: number[]; values: Series }>
  fits: TableRecord[]
  parameters: TableRecord[]
  residual_tests: TableRecord[]
  candidates: TableRecord[]
}

export type BjInnovationBlock = {
  n: number
  start: string | null
  step_seconds: number
  values: Series
  acf: Series
  ccf: Series
  bound: number | null
}

export type BjInnovationsResponse = {
  scale: string
  model: string
  unit: string
  note: string
  fit: BjInnovationBlock
  validation: BjInnovationBlock
  ccf_lags: number[]
  source: string
}
