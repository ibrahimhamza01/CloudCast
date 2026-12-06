"""Read-only access to research CSV and JSON artifacts."""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

from backend.errors import ApiError, ArtifactUnavailable

TIMESTAMP_COLUMNS = ("minute", "origin_minute", "target_minute")


@dataclass(frozen=True)
class ArtifactSpec:
    """One research file the API is allowed to read."""

    key: str
    relative_path: str
    kind: str
    required: bool
    columns: tuple[str, ...] = ()
    keys: tuple[str, ...] = ()
    used_by: tuple[str, ...] = ()


SPECS: tuple[ArtifactSpec, ...] = (
    ArtifactSpec(
        "dataset",
        "data/processed/azure_llm_one_minute.csv",
        "csv",
        True,
        (
            "minute",
            "code_request_count",
            "conversation_request_count",
            "code_context_tokens",
            "conversation_context_tokens",
            "code_generated_tokens",
            "conversation_generated_tokens",
            "total_request_count",
            "total_context_tokens",
            "total_generated_tokens",
            "total_tokens",
        ),
        used_by=(
            "GET /api/dataset",
            "GET /api/dataset/statistics",
            "GET /api/series",
            "POST /api/forecast",
            "GET /api/research/stationarity",
            "GET /api/research/stationarity/series",
            "GET /api/research/decomposition",
            "GET /api/research/parameters",
        ),
    ),
    ArtifactSpec(
        "forecast_state",
        "outputs/forecast_function/forecast_state.json",
        "json",
        True,
        keys=("family", "scale", "spec", "coefficients", "model", "fit_through"),
        used_by=("GET /api/forecast/state", "POST /api/forecast"),
    ),
    ArtifactSpec(
        "retained_parameters",
        "outputs/residual_diagnostics/retained_parameter_intervals.csv",
        "csv",
        True,
        ("scale", "model", "variant", "parameter", "estimate"),
        used_by=("POST /api/forecast", "GET /api/forecast/state"),
    ),
    ArtifactSpec(
        "lm_parameters",
        "outputs/lm_estimation/parameter_estimates.csv",
        "csv",
        True,
        ("scale", "model", "parameter", "estimate"),
        used_by=("GET /api/forecast/state",),
    ),
    ArtifactSpec(
        "published_forecast",
        "outputs/forecast_function/future_forecast.csv",
        "csv",
        True,
        ("origin_minute", "target_minute", "lead", "prediction"),
        used_by=("GET /api/forecast/published",),
    ),
    ArtifactSpec(
        "forecast_summary",
        "outputs/forecast_function/summary.json",
        "json",
        False,
        keys=("selection_rule", "selected_model", "selected_scale", "validation_RMSE"),
        used_by=("GET /api/overview",),
    ),
    ArtifactSpec(
        "validation_forecasts",
        "outputs/forecast_function/validation_forecasts.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "family",
            "horizon",
            "origin_minute",
            "target_minute",
            "actual",
            "prediction",
        ),
        used_by=("GET /api/forecast/replay", "GET /api/forecast/replay/catalog", "GET /api/research/residuals/series"),
    ),
    ArtifactSpec(
        "validation_metrics",
        "outputs/forecast_function/validation_metrics.csv",
        "csv",
        False,
        ("scale", "model", "family", "horizon", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "lm_validation_metrics",
        "outputs/lm_estimation/validation_metrics.csv",
        "csv",
        False,
        ("scale", "model", "protocol", "horizon", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "test_forecasts",
        "outputs/h_step_predictions/test_forecasts.csv",
        "csv",
        False,
        (
            "mode",
            "model",
            "horizon",
            "lead",
            "origin_minute",
            "target_minute",
            "actual",
            "prediction",
        ),
        used_by=("GET /api/forecast/replay", "GET /api/forecast/replay/catalog"),
    ),
    ArtifactSpec(
        "test_metrics",
        "outputs/h_step_predictions/test_metrics.csv",
        "csv",
        False,
        ("mode", "horizon", "model", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison", "GET /api/overview"),
    ),
    ArtifactSpec(
        "baseline_improvements",
        "outputs/h_step_predictions/baseline_improvements.csv",
        "csv",
        False,
        (
            "mode",
            "horizon",
            "baseline",
            "n",
            "baseline_RMSE",
            "SARIMA_RMSE",
            "improvement_percent",
            "validation_selected_reference",
        ),
        used_by=("GET /api/overview",),
    ),
    ArtifactSpec(
        "hstep_summary",
        "outputs/h_step_predictions/summary.json",
        "json",
        False,
        keys=("model", "refit_on_test", "selection_on_test", "notes"),
        used_by=("GET /api/overview",),
    ),
    ArtifactSpec(
        "whiteness",
        "outputs/residual_diagnostics/whiteness_tests.csv",
        "csv",
        False,
        ("scale", "model", "variant", "series", "lag", "Q_p", "LB_p"),
        used_by=("GET /api/overview",),
    ),
    ArtifactSpec(
        "base_rolling_metrics",
        "outputs/base_models/rolling_metrics.csv",
        "csv",
        False,
        ("evaluation", "horizon", "model", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "base_fixed_metrics",
        "outputs/base_models/fixed_origin_metrics.csv",
        "csv",
        False,
        ("evaluation", "horizon", "model", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "hw_metrics",
        "outputs/holt_winters/metrics.csv",
        "csv",
        False,
        ("evaluation", "model", "MAE", "RMSE", "sMAPE"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "hw_summary",
        "outputs/holt_winters/summary.json",
        "json",
        False,
        keys=("held_out_test_rows",),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "feature_validation",
        "outputs/feature_selection/validation_metrics.csv",
        "csv",
        False,
        ("horizon", "model", "n_features", "n_fit", "n_validation", "MAE", "RMSE", "sMAPE"),
        used_by=("GET /api/comparison", "GET /api/research/features"),
    ),
    ArtifactSpec(
        "mlr_test_metrics",
        "outputs/multiple_linear_regression/test_metrics.csv",
        "csv",
        False,
        ("horizon", "model", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "mlr_validation_candidates",
        "outputs/multiple_linear_regression/validation_candidates.csv",
        "csv",
        False,
        ("horizon", "evaluation", "model", "n_features", "n", "MAE", "MSE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "mlr_summary",
        "outputs/multiple_linear_regression/summary.json",
        "json",
        False,
        keys=("selection_rule", "models"),
        used_by=("GET /api/comparison",),
    ),
    # Statistical analysis.
    ArtifactSpec(
        "stationarity_tests",
        "outputs/stationarity/stationarity_tests.csv",
        "csv",
        False,
        (
            "evaluation_window",
            "transformation",
            "observations",
            "adf_statistic",
            "adf_p_value",
            "adf_lags",
            "kpss_statistic",
            "kpss_p_value",
            "kpss_lags",
            "adf_stationary_at_005",
            "kpss_stationary_at_005",
        ),
        used_by=("GET /api/research/stationarity",),
    ),
    ArtifactSpec(
        "stationarity_checks",
        "outputs/order_determination/stationarity_checks.csv",
        "csv",
        False,
        (
            "series",
            "n",
            "mean",
            "std",
            "ADF_statistic",
            "ADF_p",
            "ADF_lags",
            "KPSS_statistic",
            "KPSS_p",
            "KPSS_lags",
            "status",
            "warnings",
        ),
        used_by=("GET /api/research/stationarity",),
    ),
    ArtifactSpec(
        "stl_additive",
        "outputs/decomposition/additive_stl_components.csv",
        "csv",
        False,
        ("minute", "observed", "trend", "seasonal", "residual"),
        used_by=("GET /api/research/decomposition",),
    ),
    ArtifactSpec(
        "stl_log",
        "outputs/decomposition/multiplicative_stl_components.csv",
        "csv",
        False,
        (
            "minute",
            "observed",
            "log_observed",
            "log_trend",
            "log_seasonal",
            "log_residual",
        ),
        used_by=("GET /api/research/decomposition",),
    ),
    ArtifactSpec(
        "stl_comparison",
        "outputs/decomposition/decomposition_comparison.csv",
        "csv",
        False,
        (
            "model",
            "trend_strength",
            "seasonality_strength",
            "residual_rolling_variance_cv",
            "residual_units",
        ),
        used_by=("GET /api/research/decomposition",),
    ),
    ArtifactSpec(
        "fs_summary",
        "outputs/feature_selection/summary.json",
        "json",
        False,
        keys=(
            "design",
            "raw_input_column_count",
            "raw_standardized_rank",
            "vif_limit",
            "model_selection_rule",
            "cautions",
        ),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_correlations",
        "outputs/feature_selection/candidate_correlations.csv",
        "csv",
        False,
        ("horizon", "feature", "correlation"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_identities",
        "outputs/feature_selection/raw_identities.csv",
        "csv",
        False,
        ("identity_checked", "max_absolute_difference"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_singular_values",
        "outputs/feature_selection/raw_singular_values.csv",
        "csv",
        False,
        ("index", "singular_value"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_vif_initial",
        "outputs/feature_selection/vif_initial.csv",
        "csv",
        False,
        ("horizon", "feature", "VIF"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_vif_elimination",
        "outputs/feature_selection/vif_elimination.csv",
        "csv",
        False,
        ("horizon", "step", "removed", "VIF_before_removal", "remaining_features"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_vif_final",
        "outputs/feature_selection/vif_final.csv",
        "csv",
        False,
        ("horizon", "feature", "VIF"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_pca_variance",
        "outputs/feature_selection/pca_explained_variance.csv",
        "csv",
        False,
        ("component", "explained_variance_ratio", "cumulative_variance"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_pca_loadings",
        "outputs/feature_selection/pca_loadings.csv",
        "csv",
        False,
        ("PC_1", "PC_2", "PC_3", "PC_4", "PC_5"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_backward",
        "outputs/feature_selection/backward_elimination.csv",
        "csv",
        False,
        ("horizon", "step", "removed", "p_value", "remaining_features"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "fs_selected",
        "outputs/feature_selection/selected_features.csv",
        "csv",
        False,
        ("horizon", "selected_model", "validation_RMSE", "n_features", "features"),
        used_by=("GET /api/research/features",),
    ),
    ArtifactSpec(
        "od_summary",
        "outputs/order_determination/summary.json",
        "json",
        False,
        keys=("identification_rows", "seasonal_period", "gpac_series", "selected_orders", "notes"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_candidates",
        "outputs/order_determination/candidate_orders.csv",
        "csv",
        False,
        ("family", "p", "d", "q", "P", "D", "Q", "s", "series", "role", "evidence"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_correlations",
        "outputs/order_determination/correlations.csv",
        "csv",
        False,
        ("series", "lag", "ACF", "PACF", "overlap_pairs"),
        used_by=("GET /api/research/identification/correlations",),
    ),
    ArtifactSpec(
        "od_seasonal_lags",
        "outputs/order_determination/seasonal_lag_diagnostics.csv",
        "csv",
        False,
        ("series", "lag", "overlap_pairs", "ACF", "pairwise_Pearson"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_gpac_diff",
        "outputs/order_determination/gpac_diff.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_gpac_log_diff",
        "outputs/order_determination/gpac_log_diff.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_gpac_double_diff",
        "outputs/order_determination/gpac_double_diff.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_gpac_log_double_diff",
        "outputs/order_determination/gpac_log_double_diff.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_gpac_denominators",
        "outputs/order_determination/gpac_denominator_diagnostics.csv",
        "csv",
        False,
        ("series", "j_MA_row", "k_AR_column", "GPAC", "denominator_condition", "status"),
        used_by=("GET /api/research/identification",),
    ),
    ArtifactSpec(
        "od_gpac_stability",
        "outputs/order_determination/gpac_prefix_stability.csv",
        "csv",
        False,
        ("series", "j", "k", "two_day_GPAC", "three_day_GPAC", "absolute_change"),
        used_by=("GET /api/research/identification",),
    ),
    # Model performance.
    ArtifactSpec(
        "primary_comparison",
        "outputs/forecast_function/primary_comparison.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "family",
            "horizon",
            "n",
            "RMSE",
            "eligible_for_section17_selection",
            "selected",
            "improvement_vs_best_baseline_percent",
            "training_Q60_p",
            "validation_Q60_p",
        ),
        used_by=("GET /api/comparison", "GET /api/research/selection"),
    ),
    ArtifactSpec(
        "selection_summary",
        "outputs/final_model_selection/summary.json",
        "json",
        False,
        keys=("selected_model", "selected_scale", "primary_horizon", "best_baseline_by_horizon", "notes"),
        used_by=("GET /api/comparison", "GET /api/research/selection"),
    ),
    ArtifactSpec(
        "selected_vs_baselines",
        "outputs/final_model_selection/selected_vs_baselines.csv",
        "csv",
        False,
        ("scale", "model", "horizon", "n", "RMSE", "baseline", "baseline_RMSE", "improvement_percent"),
        used_by=("GET /api/comparison", "GET /api/research/selection"),
    ),
    ArtifactSpec(
        "improvement_matrix",
        "outputs/final_model_selection/primary_improvement_matrix.csv",
        "csv",
        False,
        ("scale", "model", "RMSE", "Average", "Naive", "Drift", "SMA 5", "SES 0.2", "Seasonal naive"),
        used_by=("GET /api/research/selection",),
    ),
    ArtifactSpec(
        "fixed_origin_blocks",
        "outputs/h_step_predictions/fixed_origin_blocks.csv",
        "csv",
        False,
        ("first_lead", "last_lead", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/research/fixed-origin",),
    ),
    ArtifactSpec(
        "hw_forecasts",
        "outputs/holt_winters/forecasts.csv",
        "csv",
        False,
        ("evaluation", "actual", "selected_hw", "minute"),
        used_by=("GET /api/research/fixed-origin",),
    ),
    # Model diagnostics.
    ArtifactSpec(
        "refit_parameters",
        "outputs/forecast_function/refit_parameters.csv",
        "csv",
        False,
        ("parameter", "estimate", "std_error", "CI_low", "CI_high", "zero_in_CI", "CI_reliable_local"),
        used_by=("GET /api/research/parameters",),
    ),
    ArtifactSpec(
        "refit_covariance",
        "outputs/forecast_function/refit_covariance.csv",
        "csv",
        False,
        ("parameter_i", "parameter_j", "covariance"),
        used_by=("GET /api/research/parameters",),
    ),
    ArtifactSpec(
        "rd_summary",
        "outputs/residual_diagnostics/summary.json",
        "json",
        False,
        keys=("original_models", "cancellations_accepted", "notes"),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "rd_covariance",
        "outputs/residual_diagnostics/parameter_covariance.csv",
        "csv",
        False,
        ("scale", "model", "variant", "parameter_i", "parameter_j", "covariance"),
        used_by=("GET /api/research/parameters",),
    ),
    ArtifactSpec(
        "rd_innovation_statistics",
        "outputs/residual_diagnostics/innovation_statistics.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "variant",
            "n",
            "first_minute",
            "last_minute",
            "unit",
            "SSE",
            "estimated_error_variance",
            "mean",
            "sample_variance",
        ),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "rd_error_variance_bias",
        "outputs/residual_diagnostics/error_variance_bias.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "variant",
            "series",
            "horizon",
            "unit",
            "n",
            "mean",
            "variance",
            "RMSE",
            "HAC_mean_p",
            "mean_CI_low",
            "mean_CI_high",
        ),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "rd_variance_ratios",
        "outputs/residual_diagnostics/variance_ratios.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "variant",
            "horizon",
            "training_one_step_variance",
            "validation_variance",
            "ratio",
            "matched_horizon",
        ),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "rd_pole_zero",
        "outputs/residual_diagnostics/pole_zero_pairs.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "variant",
            "factor",
            "pole_count",
            "zero_count",
            "pole_real",
            "pole_imag",
            "zero_real",
            "zero_imag",
            "distance",
            "near_pair",
        ),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "rd_simplification",
        "outputs/residual_diagnostics/simplification_comparison.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "trial",
            "trial_variant",
            "reason",
            "n_common",
            "delta_BIC",
            "parent_RMSE15",
            "trial_RMSE15",
            "parent_min_LB_p",
            "trial_min_LB_p",
            "accept_cancellation",
            "recommend_pruning",
        ),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "rd_bj_input_tests",
        "outputs/residual_diagnostics/bj_input_tests.csv",
        "csv",
        False,
        ("scale", "model", "variant", "split", "lag", "n", "S", "S_df", "S_p", "S_two_sided", "S_two_sided_p_nominal"),
        used_by=("GET /api/research/residuals",),
    ),
    ArtifactSpec(
        "lm_summary",
        "outputs/lm_estimation/summary.json",
        "json",
        False,
        keys=("fit_rows", "coefficient_bound", "method", "notes"),
        used_by=("GET /api/research/estimation",),
    ),
    ArtifactSpec(
        "lm_fit_diagnostics",
        "outputs/lm_estimation/fit_diagnostics.csv",
        "csv",
        False,
        (
            "scale",
            "model",
            "n_fit",
            "burn_in",
            "n_effective",
            "df",
            "SSE",
            "error_variance",
            "jacobian_rank",
            "jacobian_condition",
            "CI_reliable_local",
            "status",
            "gradient",
            "selected_start",
            "accepted_steps",
            "near_boundary",
        ),
        used_by=("GET /api/research/estimation", "GET /api/research/parameters"),
    ),
    ArtifactSpec(
        "lm_covariance",
        "outputs/lm_estimation/parameter_covariance.csv",
        "csv",
        False,
        ("scale", "model", "parameter_i", "parameter_j", "covariance"),
        used_by=("GET /api/research/parameters",),
    ),
    ArtifactSpec(
        "lm_iterations",
        "outputs/lm_estimation/lm_iterations.csv",
        "csv",
        False,
        ("scale", "model", "iteration", "SSE", "mu", "accepted", "reason"),
        used_by=("GET /api/research/estimation",),
    ),
    ArtifactSpec(
        "lm_multistart",
        "outputs/lm_estimation/multistart_results.csv",
        "csv",
        False,
        ("scale", "model", "start", "selected", "initial", "estimate", "SSE", "status", "gradient", "accepted_steps"),
        used_by=("GET /api/research/estimation",),
    ),
    ArtifactSpec(
        "lm_training_innovations",
        "outputs/lm_estimation/training_innovations.csv",
        "csv",
        False,
        ("scale", "model", "minute", "innovation"),
        used_by=("GET /api/research/residuals/series",),
    ),
    ArtifactSpec(
        "bj_summary",
        "outputs/box_jenkins/summary.json",
        "json",
        False,
        keys=("input", "fit_rows", "validation_rows", "scales", "notes"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_stationarity",
        "outputs/box_jenkins/stationarity.csv",
        "csv",
        False,
        ("scale", "series", "ADF_p", "KPSS_p", "n"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_prewhitening",
        "outputs/box_jenkins/input_prewhitening.csv",
        "csv",
        False,
        ("scale", "input_model", "nonzero_parameters", "max_AR_lag", "AR_lags", "BIC", "stable", "Q20_p", "Q60_p", "Q120_p", "selected"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_input_whiteness",
        "outputs/box_jenkins/input_whiteness.csv",
        "csv",
        False,
        ("scale", "split", "lag", "n", "Q", "df", "p"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_ccf",
        "outputs/box_jenkins/prewhitened_ccf.csv",
        "csv",
        False,
        ("scale", "lag", "CCF"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_g_gpac_raw",
        "outputs/box_jenkins/g_gpac_raw.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_h_gpac_raw",
        "outputs/box_jenkins/h_gpac_raw.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_g_gpac_log",
        "outputs/box_jenkins/g_gpac_log.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_h_gpac_log",
        "outputs/box_jenkins/h_gpac_log.csv",
        "csv",
        False,
        ("j", "1", "2", "3", "4", "5", "6", "7"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_impulse",
        "outputs/box_jenkins/impulse_response.csv",
        "csv",
        False,
        ("scale", "lag", "impulse"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_fit_diagnostics",
        "outputs/box_jenkins/fit_diagnostics.csv",
        "csv",
        False,
        ("scale", "model", "delay", "nb_degree", "nf", "nd", "nc", "reliable", "condition", "SSE", "BIC", "n", "k"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_parameters",
        "outputs/box_jenkins/parameter_estimates.csv",
        "csv",
        False,
        ("scale", "model", "parameter", "estimate", "std_error", "CI_low", "CI_high", "CI_reliable_local"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_residual_tests",
        "outputs/box_jenkins/residual_tests.csv",
        "csv",
        False,
        ("scale", "model", "split", "lag", "n", "Q", "Q_df", "Q_p", "Ljung_Box", "LB_p", "S", "S_df", "S_p", "S_two_sided", "S_two_sided_p_nominal"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_candidates",
        "outputs/box_jenkins/candidate_comparison.csv",
        "csv",
        False,
        ("scale", "model", "BIC", "n_parameters", "fit_pass", "validation_pass", "RMSE_1", "RMSE_15", "RMSE_30", "RMSE_60"),
        used_by=("GET /api/research/box-jenkins",),
    ),
    ArtifactSpec(
        "bj_innovations",
        "outputs/box_jenkins/conditional_innovations.csv",
        "csv",
        False,
        ("scale", "model", "split", "minute", "innovation", "input_prewhitened"),
        used_by=("GET /api/research/box-jenkins/innovations", "GET /api/research/residuals/series"),
    ),
)

_BY_KEY = {spec.key: spec for spec in SPECS}


class ArtifactStore:
    """Cache research artifacts. Callers cannot choose filesystem paths."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self._lock = threading.Lock()
        self._frames: dict[str, pd.DataFrame] = {}
        self._json: dict[str, dict] = {}

    def spec(self, key: str) -> ArtifactSpec:
        try:
            return _BY_KEY[key]
        except KeyError as exc:
            raise ArtifactUnavailable(key) from exc

    def path_for(self, key: str) -> Path:
        return self.root / self.spec(key).relative_path

    def available(self, key: str) -> bool:
        return self.path_for(key).is_file()

    def get_csv(self, key: str) -> pd.DataFrame:
        """Return a cached frame. The file on disk is never written."""
        spec = self.spec(key)
        if spec.kind != "csv":
            raise ArtifactUnavailable(key)
        with self._lock:
            cached = self._frames.get(key)
            if cached is not None:
                return cached
            frame = self._read_csv(spec)
            self._frames[key] = frame
            return frame

    def get_json(self, key: str) -> dict:
        spec = self.spec(key)
        if spec.kind != "json":
            raise ArtifactUnavailable(key)
        with self._lock:
            cached = self._json.get(key)
            if cached is not None:
                return cached
            payload = self._read_json(spec)
            self._json[key] = payload
            return payload

    def require(self, key: str) -> None:
        """Load a required artifact or raise if it is missing or invalid."""
        spec = self.spec(key)
        if spec.kind == "csv":
            self.get_csv(key)
        else:
            self.get_json(key)

    def inventory(self) -> list[dict[str, object]]:
        """Deployment listing. Relative paths only."""
        rows: list[dict[str, object]] = []
        for spec in SPECS:
            path = self.root / spec.relative_path
            present = path.is_file()
            rows.append(
                {
                    "path": spec.relative_path,
                    "bytes": path.stat().st_size if present else None,
                    "required": spec.required,
                    "present": present,
                    "used_by": list(spec.used_by),
                }
            )
        return rows

    def _read_csv(self, spec: ArtifactSpec) -> pd.DataFrame:
        path = self.root / spec.relative_path
        if not path.is_file():
            raise ArtifactUnavailable(spec.key)
        frame = pd.read_csv(path)
        missing = [column for column in spec.columns if column not in frame.columns]
        if missing:
            raise ApiError(
                f"Research artifact '{spec.key}' is missing required columns.",
                status=500,
                code="invalid_artifact",
                details={"artifact": spec.key, "columns": missing},
            )
        for column in TIMESTAMP_COLUMNS:
            if column in frame.columns:
                frame[column] = pd.to_datetime(frame[column], utc=True, errors="raise")
        return frame

    def _read_json(self, spec: ArtifactSpec) -> dict:
        path = self.root / spec.relative_path
        if not path.is_file():
            raise ArtifactUnavailable(spec.key)
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise ApiError(
                f"Research artifact '{spec.key}' is not a JSON object.",
                status=500,
                code="invalid_artifact",
                details={"artifact": spec.key},
            )
        missing = [key for key in spec.keys if key not in payload]
        if missing:
            raise ApiError(
                f"Research artifact '{spec.key}' is missing required keys.",
                status=500,
                code="invalid_artifact",
                details={"artifact": spec.key, "keys": missing},
            )
        return payload
