"""Published research results for the analysis, performance and diagnostics pages.

Every value comes from a saved artifact, except presentation series that are
recomputed with the same conventions as the scripts that produced the
artifacts: transformations and rolling statistics (script 03) and residual
autocorrelations (script 12). Nothing here estimates or selects a model.
"""

from __future__ import annotations

import json
import math
import threading
from collections.abc import Callable
from typing import Any

import numpy as np
import pandas as pd

from backend.errors import ApiError, ArtifactUnavailable
from backend.serialize import iso_utc
from backend.services.artifacts import ArtifactStore
from backend.services.dataset import DatasetService
from backend.services.forecast import SELECTED_MODEL

TOKENS = "generated tokens per minute"
LOG_TOKENS = "log1p(generated tokens per minute)"
SEASONAL_PERIOD = 1440
ROLLING_WINDOW = 1440
ASSESSMENT_ROWS = 5760
IDENTIFICATION_ROWS = 4320
KPSS_TABLE_BOUNDS = (0.01, 0.10)
RESIDUAL_ACF_LAGS = 120

TRANSFORMATIONS: dict[str, dict[str, str]] = {
    "raw": {"label": "Raw", "artifact": "Raw", "unit": TOKENS},
    "log": {"label": "Log", "artifact": "Log", "unit": LOG_TOKENS},
    "diff": {
        "label": "First difference",
        "artifact": "First difference",
        "unit": "change in generated tokens per minute",
    },
    "log_diff": {
        "label": "Log first difference",
        "artifact": "Log + first difference",
        "unit": "change in log1p(generated tokens per minute)",
    },
    "seasonal_diff": {
        "label": "Daily seasonal difference",
        "artifact": "Daily seasonal difference",
        "unit": "change from the same minute one day earlier (generated tokens per minute)",
    },
    "log_seasonal_diff": {
        "label": "Log daily seasonal difference",
        "artifact": "Log + daily seasonal difference",
        "unit": "change from the same minute one day earlier (log1p scale)",
    },
}

IDENTIFICATION_SERIES: dict[str, str] = {
    "raw": "Raw",
    "log": "Log",
    "diff": "First difference",
    "log_diff": "Log first difference",
    "seasonal_diff": "Daily seasonal difference",
    "log_seasonal_diff": "Log daily seasonal difference",
    "double_diff": "First + daily seasonal difference",
    "log_double_diff": "Log first + daily seasonal difference",
}
GPAC_SERIES = ("diff", "log_diff", "double_diff", "log_double_diff")

RETAINED_MODELS: tuple[tuple[str, str], ...] = (
    ("raw", "ARIMA(0,1,1)"),
    ("raw", "ARIMA(1,1,1)"),
    ("raw", SELECTED_MODEL),
    ("raw", "SARIMA(0,1,1)(0,1,1)[1440]"),
    ("log", "ARIMA(0,1,1)"),
    ("log", "ARIMA(1,1,1)"),
    ("log", SELECTED_MODEL),
    ("log", "SARIMA(0,1,1)(0,1,1)[1440]"),
    ("raw", "BJ(0,0,0,5,1)"),
)
BJ_RETAINED = "BJ(0,0,0,5,1)"


class ResearchService:
    """Assemble page payloads from allowlisted artifacts and cache the results."""

    def __init__(self, artifacts: ArtifactStore, dataset: DatasetService) -> None:
        self.artifacts = artifacts
        self.dataset = dataset
        self._lock = threading.Lock()
        self._cache: dict[tuple[str, ...], dict[str, object]] = {}

    def _cached(self, key: tuple[str, ...], build: Callable[[], dict[str, object]]) -> dict[str, object]:
        with self._lock:
            hit = self._cache.get(key)
        if hit is not None:
            return hit
        payload = build()
        with self._lock:
            self._cache[key] = payload
        return payload

    # Statistical analysis ------------------------------------------------

    def stationarity(self) -> dict[str, object]:
        return self._cached(("stationarity",), self._stationarity)

    def _stationarity(self) -> dict[str, object]:
        tests = self.artifacts.get_csv("stationarity_tests")
        checks = self.artifacts.get_csv("stationarity_checks")
        by_name = {str(row["transformation"]): row for row in tests.to_dict(orient="records")}
        assessment = []
        for key, info in TRANSFORMATIONS.items():
            row = by_name.get(info["artifact"])
            if row is None:
                continue
            assessment.append(
                {
                    "key": key,
                    "label": info["label"],
                    "unit": info["unit"],
                    "observations": int(row["observations"]),
                    "adf_statistic": float(row["adf_statistic"]),
                    "adf_p_value": float(row["adf_p_value"]),
                    "adf_lags": int(row["adf_lags"]),
                    "kpss_statistic": float(row["kpss_statistic"]),
                    "kpss_p_value": float(row["kpss_p_value"]),
                    "kpss_p_relation": _kpss_relation(float(row["kpss_p_value"])),
                    "kpss_lags": int(row["kpss_lags"]),
                    "adf_rejects_unit_root": _is_true(row["adf_stationary_at_005"]),
                    "kpss_rejects_stationarity": not _is_true(row["kpss_stationary_at_005"]),
                }
            )
        identification = []
        for row in checks.to_dict(orient="records"):
            key = str(row["series"])
            identification.append(
                {
                    "key": key,
                    "label": IDENTIFICATION_SERIES.get(key, key),
                    "observations": int(row["n"]),
                    "mean": _float(row["mean"]),
                    "std": _float(row["std"]),
                    "adf_statistic": _float(row["ADF_statistic"]),
                    "adf_p_value": _float(row["ADF_p"]),
                    "adf_lags": _int(row["ADF_lags"]),
                    "kpss_statistic": _float(row["KPSS_statistic"]),
                    "kpss_p_value": _float(row["KPSS_p"]),
                    "kpss_p_relation": _kpss_relation(_float(row["KPSS_p"])),
                    "kpss_lags": _int(row["KPSS_lags"]),
                    "status": str(row["status"]),
                }
            )
        frame = self.dataset.frame
        return {
            "samples": {
                "assessment": {
                    "label": "Days 1-4 training sample",
                    "rows": ASSESSMENT_ROWS,
                    "start": iso_utc(frame["minute"].iloc[0]),
                    "end": iso_utc(frame["minute"].iloc[ASSESSMENT_ROWS - 1]),
                    "settings": {
                        "adf": "Constant, lag order chosen by AIC (statsmodels default maximum)",
                        "kpss": "Level stationarity (constant), automatic bandwidth",
                    },
                    "source": "stationarity/stationarity_tests.csv",
                },
                "identification": {
                    "label": "Days 1-3 identification sample",
                    "rows": IDENTIFICATION_ROWS,
                    "start": iso_utc(frame["minute"].iloc[0]),
                    "end": iso_utc(frame["minute"].iloc[IDENTIFICATION_ROWS - 1]),
                    "settings": {
                        "adf": "Constant, lag order chosen by AIC with at most 30 lags",
                        "kpss": "Level stationarity (constant), automatic bandwidth",
                    },
                    "source": "order_determination/stationarity_checks.csv",
                },
            },
            "kpss_table_bounds": list(KPSS_TABLE_BOUNDS),
            "significance": 0.05,
            "assessment": assessment,
            "identification": identification,
            "transformations": [
                {"key": key, "label": info["label"], "unit": info["unit"]}
                for key, info in TRANSFORMATIONS.items()
            ],
            "rolling_window": ROLLING_WINDOW,
            "selected_candidate": "log_diff",
        }

    def stationarity_series(self, transformation: str) -> dict[str, object]:
        if transformation not in TRANSFORMATIONS:
            raise ApiError(
                "Unknown transformation.",
                code="bad_request",
                details={"transformations": list(TRANSFORMATIONS)},
            )
        return self._cached(("stationarity_series", transformation), lambda: self._series(transformation))

    def _series(self, transformation: str) -> dict[str, object]:
        frame = self.dataset.frame
        target = pd.Series(self.dataset.target, dtype=float)
        log_target = np.log1p(target)
        builders: dict[str, Callable[[], pd.Series]] = {
            "raw": lambda: target,
            "log": lambda: log_target,
            "diff": lambda: target.diff(),
            "log_diff": lambda: log_target.diff(),
            "seasonal_diff": lambda: target.diff(SEASONAL_PERIOD),
            "log_seasonal_diff": lambda: log_target.diff(SEASONAL_PERIOD),
        }
        series = builders[transformation]()
        info = TRANSFORMATIONS[transformation]
        return {
            "transformation": transformation,
            "label": info["label"],
            "unit": info["unit"],
            "start": iso_utc(frame["minute"].iloc[0]),
            "step_seconds": 60,
            "length": int(len(series)),
            "assessment_rows": ASSESSMENT_ROWS,
            "rolling_window": ROLLING_WINDOW,
            "values": series.to_numpy(),
            "rolling_mean": series.rolling(ROLLING_WINDOW).mean().to_numpy(),
            "rolling_variance": series.rolling(ROLLING_WINDOW).var().to_numpy(),
            "convention": (
                "Full five-day series with trailing 1,440-minute rolling mean and sample variance, "
                "as plotted by the stationarity script. Formal tests use only the first 5,760 minutes."
            ),
        }

    def decomposition(self, method: str) -> dict[str, object]:
        if method not in {"additive", "log"}:
            raise ApiError(
                "Unknown decomposition.",
                code="bad_request",
                details={"methods": ["additive", "log"]},
            )
        return self._cached(("decomposition", method), lambda: self._decomposition(method))

    def _decomposition(self, method: str) -> dict[str, object]:
        comparison = self.artifacts.get_csv("stl_comparison")
        strengths = []
        for row in comparison.to_dict(orient="records"):
            name = str(row["model"])
            strengths.append(
                {
                    "method": "additive" if name == "additive" else "log",
                    "label": "Additive" if name == "additive" else "Log-scale (multiplicative)",
                    "trend_strength": float(row["trend_strength"]),
                    "seasonal_strength": float(row["seasonality_strength"]),
                    "residual_rolling_variance_cv": float(row["residual_rolling_variance_cv"]),
                    "residual_units": str(row["residual_units"]),
                }
            )
        if method == "additive":
            table = self.artifacts.get_csv("stl_additive")
            columns = {"observed": "observed", "trend": "trend", "seasonal": "seasonal", "residual": "residual"}
            unit = TOKENS
            source = "decomposition/additive_stl_components.csv"
        else:
            table = self.artifacts.get_csv("stl_log")
            columns = {
                "observed": "log_observed",
                "trend": "log_trend",
                "seasonal": "log_seasonal",
                "residual": "log_residual",
            }
            unit = LOG_TOKENS
            source = "decomposition/multiplicative_stl_components.csv"
        self._check_minutes(table, "decomposition")
        components = {name: table[column].to_numpy() for name, column in columns.items()}
        return {
            "method": method,
            "unit": unit,
            "period": SEASONAL_PERIOD,
            "robust": True,
            "sample": "Full five-day series (descriptive, not an out-of-sample evaluation)",
            "start": iso_utc(table["minute"].iloc[0]),
            "step_seconds": 60,
            "length": int(len(table)),
            "components": components,
            "strengths": strengths,
            "sources": [source, "decomposition/decomposition_comparison.csv"],
        }

    def features(self) -> dict[str, object]:
        return self._cached(("features",), self._features)

    def _features(self) -> dict[str, object]:
        summary = self.artifacts.get_json("fs_summary")
        loadings = self.artifacts.get_csv("fs_pca_loadings")
        first = loadings.columns[0]
        pcs = [column for column in loadings.columns if str(column).startswith("PC_")]
        return {
            "protocol": "target_aligned_validation",
            "protocol_note": (
                "Feature screening used the target-aligned Day 4 design, in which longer horizons "
                "include origins before the end of Day 3. These results are not comparable with "
                "the strict origin-aligned validation that selected the forecasting model."
            ),
            "design": summary.get("design"),
            "raw_input_column_count": summary.get("raw_input_column_count"),
            "raw_standardized_rank": summary.get("raw_standardized_rank"),
            "vif_limit": summary.get("vif_limit"),
            "selection_rule": summary.get("model_selection_rule"),
            "cautions": list(summary.get("cautions", [])),
            "correlations": _records(self.artifacts.get_csv("fs_correlations")),
            "identities": _records(self.artifacts.get_csv("fs_identities")),
            "singular_values": _records(self.artifacts.get_csv("fs_singular_values")),
            "vif_initial": _records(self.artifacts.get_csv("fs_vif_initial")),
            "vif_elimination": _records(self.artifacts.get_csv("fs_vif_elimination")),
            "vif_final": _records(self.artifacts.get_csv("fs_vif_final")),
            "pca_variance": _records(self.artifacts.get_csv("fs_pca_variance")),
            "pca_loadings": {
                "features": [str(item) for item in loadings[first]],
                "components": pcs,
                "values": loadings[pcs].to_numpy(),
            },
            "backward_elimination": _records(self.artifacts.get_csv("fs_backward")),
            "selected": [
                {**row, "features": [item.strip() for item in str(row["features"]).split(";")]}
                for row in _records(self.artifacts.get_csv("fs_selected"))
            ],
            "validation": _records(self.artifacts.get_csv("feature_validation")),
            "sources": ["feature_selection/"],
        }

    def identification(self) -> dict[str, object]:
        return self._cached(("identification",), self._identification)

    def _identification(self) -> dict[str, object]:
        summary = self.artifacts.get_json("od_summary")
        candidates = self.artifacts.get_csv("od_candidates")
        denominators = self.artifacts.get_csv("od_gpac_denominators")
        gpac = {}
        for key in GPAC_SERIES:
            table = self.artifacts.get_csv(f"od_gpac_{key}")
            diagnostics = denominators[denominators["series"] == key]
            status = {
                (int(row["j_MA_row"]), int(row["k_AR_column"])): str(row["status"])
                for row in diagnostics.to_dict(orient="records")
            }
            gpac[key] = {
                "label": IDENTIFICATION_SERIES[key],
                **_gpac(table),
                "status": [
                    [status.get((int(j), k), "not_computed") for k in range(1, 8)] for j in table["j"]
                ],
            }
        stability = self.artifacts.get_csv("od_gpac_stability")
        seasonal = self.artifacts.get_csv("od_seasonal_lags")
        correlations = self.artifacts.get_csv("od_correlations")
        available = [key for key in IDENTIFICATION_SERIES if key in set(correlations["series"])]
        return {
            "sample": {
                "label": "Days 1-3 identification sample",
                "rows": int(summary["identification_rows"]),
                "start": _iso(summary.get("first_minute")),
                "end": _iso(summary.get("last_minute")),
            },
            "gpac_self_test": summary.get("gpac_self_test"),
            "seasonal_period": int(summary["seasonal_period"]),
            "series": [{"key": key, "label": IDENTIFICATION_SERIES[key]} for key in available],
            "gpac": gpac,
            "gpac_rule": (
                "Rows j are MA orders and columns k are AR orders. Cells whose denominator matrix "
                "was numerically unstable are left empty."
            ),
            "gpac_stability": _records(stability),
            "seasonal_lags": [
                {**row, "label": IDENTIFICATION_SERIES.get(str(row["series"]), str(row["series"]))}
                for row in _records(seasonal)
            ],
            "candidates": _records(candidates),
            "notes": list(summary.get("notes", [])),
            "sources": ["order_determination/"],
        }

    def correlations(self, series: str) -> dict[str, object]:
        if series not in IDENTIFICATION_SERIES:
            raise ApiError(
                "Unknown series.",
                code="bad_request",
                details={"series": list(IDENTIFICATION_SERIES)},
            )
        return self._cached(("correlations", series), lambda: self._correlations(series))

    def _correlations(self, series: str) -> dict[str, object]:
        table = self.artifacts.get_csv("od_correlations")
        subset = table[table["series"] == series].sort_values("lag")
        if subset.empty:
            raise ArtifactUnavailable("od_correlations")
        n = int(subset.iloc[0]["overlap_pairs"])
        pacf = subset[subset["PACF"].notna()]
        return {
            "series": series,
            "label": IDENTIFICATION_SERIES[series],
            "n": n,
            "bound": 1.96 / math.sqrt(n),
            "bound_rule": "Approximate 95% white-noise band, plus or minus 1.96 divided by the square root of n",
            "seasonal_period": SEASONAL_PERIOD,
            "acf": {"lags": subset["lag"].to_numpy(), "values": subset["ACF"].to_numpy()},
            "pacf": {"lags": pacf["lag"].to_numpy(), "values": pacf["PACF"].to_numpy()},
            "acf_convention": "Biased (not lag-adjusted) sample ACF computed by FFT",
            "pacf_convention": "Levinson-Durbin with biased autocovariances, lags 1-60",
            "source": "order_determination/correlations.csv",
        }

    # Model performance -----------------------------------------------------

    def selection(self) -> dict[str, object]:
        return self._cached(("selection",), self._selection)

    def _selection(self) -> dict[str, object]:
        primary = self.artifacts.get_csv("primary_comparison")
        summary = self.artifacts.get_json("selection_summary")
        forecast_summary = self.artifacts.get_json("forecast_summary")
        matrix = self.artifacts.get_csv("improvement_matrix")
        rows = []
        for row in primary.to_dict(orient="records"):
            rows.append(
                {
                    "scale": str(row["scale"]),
                    "model": str(row["model"]),
                    "family": str(row["family"]),
                    "horizon": int(row["horizon"]),
                    "n": int(row["n"]),
                    "RMSE": float(row["RMSE"]),
                    "MAE": _float(row.get("MAE")),
                    "sMAPE": _float(row.get("sMAPE")),
                    "Bias": _float(row.get("Bias")),
                    "eligible": _is_true(row["eligible_for_section17_selection"]),
                    "selected": _is_true(row["selected"]),
                    "improvement_vs_best_baseline_percent": _float(row["improvement_vs_best_baseline_percent"]),
                    "training_Q60_p": _float(row["training_Q60_p"]),
                    "validation_Q60_p": _float(row["validation_Q60_p"]),
                }
            )
        baselines = [column for column in matrix.columns if column not in {"scale", "model", "family", "RMSE", "n", "horizon"}]
        return {
            "criterion": forecast_summary.get("selection_rule"),
            "selected_model": summary["selected_model"],
            "selected_scale": summary["selected_scale"],
            "primary_horizon": int(summary["primary_horizon"]),
            "best_baseline_by_horizon": summary["best_baseline_by_horizon"],
            "test_metrics_used": summary.get("test_metrics_used"),
            "notes": list(summary.get("notes", [])) + list(forecast_summary.get("notes", [])),
            "rows": rows,
            "improvement_matrix": {
                "baselines": baselines,
                "rows": [
                    {
                        "scale": str(row["scale"]),
                        "model": str(row["model"]),
                        "RMSE": float(row["RMSE"]),
                        "improvements": {name: _float(row[name]) for name in baselines},
                    }
                    for row in matrix.to_dict(orient="records")
                ],
            },
            "sources": [
                "forecast_function/primary_comparison.csv",
                "forecast_function/summary.json",
                "final_model_selection/summary.json",
                "final_model_selection/primary_improvement_matrix.csv",
            ],
        }

    def fixed_origin(self) -> dict[str, object]:
        return self._cached(("fixed_origin",), self._fixed_origin)

    def _fixed_origin(self) -> dict[str, object]:
        forecasts = self.artifacts.get_csv("test_forecasts")
        fixed = forecasts[forecasts["mode"] == "fixed"]
        sarima = fixed[fixed["model"] == SELECTED_MODEL].sort_values("lead")
        seasonal = fixed[fixed["model"] == "Seasonal naive"].sort_values("lead")
        if sarima.empty or seasonal.empty or len(sarima) != len(seasonal):
            raise ArtifactUnavailable("test_forecasts")
        origins = sarima["origin_minute"].unique()
        if len(origins) != 1:
            raise ApiError("Fixed-origin forecasts have more than one origin.", status=500, code="invalid_artifact")
        targets = sarima["target_minute"].reset_index(drop=True)
        if not targets.equals(seasonal["target_minute"].reset_index(drop=True)):
            raise ApiError("Fixed-origin trajectories are not aligned.", status=500, code="invalid_artifact")
        holt = None
        try:
            hw = self.artifacts.get_csv("hw_forecasts")
            test = hw[hw["evaluation"] == "test"].sort_values("minute").reset_index(drop=True)
            if len(test) == len(targets) and test["minute"].equals(targets) and np.allclose(
                test["actual"].to_numpy(), sarima["actual"].to_numpy()
            ):
                holt = test["selected_hw"].to_numpy()
        except ArtifactUnavailable:
            holt = None
        blocks = self.artifacts.get_csv("fixed_origin_blocks")
        return {
            "origin": iso_utc(pd.Timestamp(origins[0])),
            "steps": int(len(sarima)),
            "start": iso_utc(targets.iloc[0]),
            "step_seconds": 60,
            "unit": TOKENS,
            "actual": sarima["actual"].to_numpy(),
            "trajectories": [
                {"model": SELECTED_MODEL, "label": "Selected SARIMA", "values": sarima["prediction"].to_numpy(),
                 "source": "h_step_predictions/test_forecasts.csv"},
                {"model": "Seasonal naive", "label": "Seasonal naive", "values": seasonal["prediction"].to_numpy(),
                 "source": "h_step_predictions/test_forecasts.csv"},
                *(
                    []
                    if holt is None
                    else [{"model": "Selected Holt-Winters", "label": "Holt-Winters", "values": holt,
                           "source": "holt_winters/forecasts.csv"}]
                ),
            ],
            "lead_blocks": _records(blocks),
            "lead_block_note": (
                "Errors of the selected SARIMA path grouped by lead time. These are realized test "
                "errors, not prediction intervals."
            ),
            "sources": [
                "h_step_predictions/test_forecasts.csv",
                "h_step_predictions/fixed_origin_blocks.csv",
                "holt_winters/forecasts.csv",
            ],
        }

    # Model diagnostics -------------------------------------------------------

    def parameters(self) -> dict[str, object]:
        return self._cached(("parameters",), self._parameters)

    def _parameters(self) -> dict[str, object]:
        state = self.artifacts.get_json("forecast_state")
        refit = self.artifacts.get_csv("refit_parameters")
        refit_cov = self.artifacts.get_csv("refit_covariance")
        retained = self.artifacts.get_csv("retained_parameters")
        lm_fit = self.artifacts.get_csv("lm_fit_diagnostics")
        rd_cov = self.artifacts.get_csv("rd_covariance")

        operational = {
            "label": "Operational coefficients",
            "purpose": "Days 1-4 refit used for the published forecast and the Day 5 test",
            "fit_through": _iso(state.get("fit_through")),
            "fit_minutes": _int(state.get("fit_rows")),
            "n_effective": _int(state.get("n_effective")),
            "status": state.get("status"),
            "error_variance": state.get("estimated_error_variance"),
            "parameters": [_interval(row) for row in refit.to_dict(orient="records")],
            "covariance": _matrix(refit_cov, "parameter_i", "parameter_j"),
            "sources": [
                "forecast_function/forecast_state.json",
                "forecast_function/refit_parameters.csv",
                "forecast_function/refit_covariance.csv",
            ],
        }

        selected = retained[
            (retained["scale"] == "raw") & (retained["model"] == SELECTED_MODEL) & (retained["variant"] == "original")
        ]
        fit = lm_fit[(lm_fit["scale"] == "raw") & (lm_fit["model"] == SELECTED_MODEL)]
        fit_row = fit.iloc[0].to_dict() if not fit.empty else {}
        validation_cov = rd_cov[
            (rd_cov["scale"] == "raw") & (rd_cov["model"] == SELECTED_MODEL) & (rd_cov["variant"] == "original")
        ]
        validation = {
            "label": "Validation coefficients",
            "purpose": "Days 1-3 estimate that produced the Day 4 validation forecasts used for selection",
            "fit_through": iso_utc(self.dataset.frame["minute"].iloc[IDENTIFICATION_ROWS - 1]),
            "fit_minutes": IDENTIFICATION_ROWS,
            "n_effective": _int(fit_row.get("n_effective")),
            "status": fit_row.get("status"),
            "error_variance": _float(fit_row.get("error_variance")),
            "parameters": [_interval(row) for row in selected.to_dict(orient="records")],
            "covariance": _matrix(validation_cov, "parameter_i", "parameter_j"),
            "sources": [
                "residual_diagnostics/retained_parameter_intervals.csv",
                "residual_diagnostics/parameter_covariance.csv",
                "lm_estimation/fit_diagnostics.csv",
            ],
        }

        models = []
        originals = retained[retained["variant"] == "original"]
        for scale, model in RETAINED_MODELS:
            subset = originals[(originals["scale"] == scale) & (originals["model"] == model)]
            if subset.empty:
                continue
            models.append(
                {
                    "scale": scale,
                    "model": model,
                    "selected": scale == "raw" and model == SELECTED_MODEL,
                    "parameters": [_interval(row) for row in subset.to_dict(orient="records")],
                }
            )
        return {
            "model": SELECTED_MODEL,
            "scale": "raw",
            "interval_level": 0.95,
            "interval_note": (
                "Local 95% intervals from the conditional least-squares Jacobian. They describe "
                "coefficient uncertainty and are not forecast prediction intervals."
            ),
            "operational": operational,
            "validation": validation,
            "retained": models,
            "retained_source": "residual_diagnostics/retained_parameter_intervals.csv",
        }

    def residuals(self) -> dict[str, object]:
        return self._cached(("residuals",), self._residuals)

    def _residuals(self) -> dict[str, object]:
        summary = self.artifacts.get_json("rd_summary")
        whiteness = self.artifacts.get_csv("whiteness")
        stats = self.artifacts.get_csv("rd_innovation_statistics")
        bias = self.artifacts.get_csv("rd_error_variance_bias")
        ratios = self.artifacts.get_csv("rd_variance_ratios")
        poles = self.artifacts.get_csv("rd_pole_zero")
        simplification = self.artifacts.get_csv("rd_simplification")
        bj_inputs = self.artifacts.get_csv("rd_bj_input_tests")
        return {
            "models": [
                {"scale": scale, "model": model, "selected": scale == "raw" and model == SELECTED_MODEL}
                for scale, model in RETAINED_MODELS
            ],
            "threshold": 0.05,
            "innovation_statistics": _records(stats),
            "whiteness": _records(whiteness),
            "error_variance_bias": _records(bias),
            "variance_ratios": _records(ratios),
            "pole_zero": _records(poles),
            "simplification": _records(simplification),
            "bj_input_tests": _records(bj_inputs),
            "cancellations_accepted": summary.get("cancellations_accepted"),
            "notes": list(summary.get("notes", [])),
            "sources": [
                "residual_diagnostics/whiteness_tests.csv",
                "residual_diagnostics/innovation_statistics.csv",
                "residual_diagnostics/error_variance_bias.csv",
                "residual_diagnostics/variance_ratios.csv",
                "residual_diagnostics/pole_zero_pairs.csv",
                "residual_diagnostics/simplification_comparison.csv",
                "residual_diagnostics/bj_input_tests.csv",
            ],
        }

    def residual_series(self, scale: str, model: str) -> dict[str, object]:
        if (scale, model) not in RETAINED_MODELS:
            raise ApiError(
                "Residual series are published only for the nine retained models.",
                code="bad_request",
                details={"models": [{"scale": s, "model": m} for s, m in RETAINED_MODELS]},
            )
        return self._cached(("residual_series", scale, model), lambda: self._residual_series(scale, model))

    def _residual_series(self, scale: str, model: str) -> dict[str, object]:
        if model == BJ_RETAINED:
            table = self.artifacts.get_csv("bj_innovations")
            subset = table[(table["scale"] == scale) & (table["model"] == model) & (table["split"] == "fit")]
            training_source = "box_jenkins/conditional_innovations.csv"
            training_unit = "standardized first difference of generated tokens"
        else:
            table = self.artifacts.get_csv("lm_training_innovations")
            subset = table[(table["scale"] == scale) & (table["model"] == model)]
            training_source = "lm_estimation/training_innovations.csv"
            training_unit = TOKENS if scale == "raw" else LOG_TOKENS
        subset = subset.sort_values("minute")
        if subset.empty:
            raise ArtifactUnavailable("training_innovations")
        innovations = subset["innovation"].to_numpy(dtype=float)

        forecasts = self.artifacts.get_csv("validation_forecasts")
        steps = forecasts[
            (forecasts["scale"] == scale) & (forecasts["model"] == model) & (forecasts["horizon"] == 1)
        ].sort_values("target_minute")
        errors = (steps["actual"] - steps["prediction"]).to_numpy(dtype=float)

        def block(values: np.ndarray) -> dict[str, object]:
            n = int(len(values))
            return {
                "n": n,
                "mean": float(np.mean(values)) if n else None,
                "variance": float(np.var(values, ddof=1)) if n > 1 else None,
                "acf": _acf(values, RESIDUAL_ACF_LAGS) if n > RESIDUAL_ACF_LAGS else [],
                "bound": 1.96 / math.sqrt(n) if n else None,
            }

        return {
            "scale": scale,
            "model": model,
            "training": {
                "label": "Conditional training innovations",
                "unit": training_unit,
                "start": iso_utc(subset["minute"].iloc[0]),
                "end": iso_utc(subset["minute"].iloc[-1]),
                "step_seconds": 60,
                "values": innovations,
                **block(innovations),
                "source": training_source,
            },
            "validation": {
                "label": "Day 4 one-step operational errors",
                "unit": TOKENS,
                "start": None if steps.empty else iso_utc(steps["target_minute"].iloc[0]),
                "end": None if steps.empty else iso_utc(steps["target_minute"].iloc[-1]),
                "step_seconds": 60,
                "values": errors,
                **block(errors),
                "source": "forecast_function/validation_forecasts.csv",
            },
            "acf_lags": RESIDUAL_ACF_LAGS,
            "acf_convention": (
                "Mean-removed sample autocorrelation normalized by the lag-0 sum of squares, lags 1-120, "
                "with an approximate 95% band of plus or minus 1.96 divided by the square root of n."
            ),
        }

    def estimation(self) -> dict[str, object]:
        return self._cached(("estimation",), self._estimation)

    def _estimation(self) -> dict[str, object]:
        summary = self.artifacts.get_json("lm_summary")
        fits = self.artifacts.get_csv("lm_fit_diagnostics")
        estimates = self.artifacts.get_csv("lm_parameters")
        iterations = self.artifacts.get_csv("lm_iterations")
        multistart = self.artifacts.get_csv("lm_multistart")
        traces = []
        for (scale, model), group in iterations.groupby(["scale", "model"], sort=False):
            group = group.sort_values("iteration")
            first = float(group["SSE"].iloc[0])
            traces.append(
                {
                    "scale": str(scale),
                    "model": str(model),
                    "iteration": group["iteration"].to_numpy(),
                    "relative_sse": (group["SSE"] / first).to_numpy() if first > 0 else [],
                    "mu": group["mu"].to_numpy(),
                    "accepted": [_is_true(item) for item in group["accepted"]],
                }
            )
        starts = []
        for row in multistart.to_dict(orient="records"):
            starts.append(
                {
                    "scale": str(row["scale"]),
                    "model": str(row["model"]),
                    "start": _int(row["start"]),
                    "selected": _is_true(row["selected"]),
                    "initial": _vector(row["initial"]),
                    "estimate": _vector(row["estimate"]),
                    "SSE": _float(row["SSE"]),
                    "status": str(row["status"]),
                    "gradient": _float(row["gradient"]),
                    "accepted_steps": _int(row["accepted_steps"]),
                }
            )
        return {
            "method": summary.get("method"),
            "fit_rows": summary.get("fit_rows"),
            "coefficient_bound": summary.get("coefficient_bound"),
            "notes": list(summary.get("notes", [])),
            "fits": _records(fits),
            "estimates": _records(estimates),
            "traces": traces,
            "multistart": starts,
            "sources": [
                "lm_estimation/summary.json",
                "lm_estimation/fit_diagnostics.csv",
                "lm_estimation/parameter_estimates.csv",
                "lm_estimation/lm_iterations.csv",
                "lm_estimation/multistart_results.csv",
            ],
        }

    def box_jenkins(self) -> dict[str, object]:
        return self._cached(("box_jenkins",), self._box_jenkins)

    def _box_jenkins(self) -> dict[str, object]:
        summary = self.artifacts.get_json("bj_summary")
        scales = {}
        for scale, block in (summary.get("scales") or {}).items():
            polynomials = (block.get("polynomials") or {}).get(block.get("retained_for_comparison"))
            scales[scale] = {
                key: value
                for key, value in block.items()
                if key not in {"polynomials", "candidate_validation_RMSE"}
            }
            scales[scale]["retained_polynomials"] = polynomials
        ccf = self.artifacts.get_csv("bj_ccf")
        innovations = self.artifacts.get_csv("bj_innovations")
        fit_n = int(
            len(innovations[(innovations["scale"] == "raw") & (innovations["model"] == BJ_RETAINED) & (innovations["split"] == "fit")])
        )
        return {
            "input": summary.get("input"),
            "fit_rows": summary.get("fit_rows"),
            "validation_rows": summary.get("validation_rows"),
            "retained_model": BJ_RETAINED,
            "retained_scale": "raw",
            "notes": list(summary.get("notes", [])),
            "scales": scales,
            "stationarity": _records(self.artifacts.get_csv("bj_stationarity")),
            "prewhitening": _records(self.artifacts.get_csv("bj_prewhitening")),
            "input_whiteness": _records(self.artifacts.get_csv("bj_input_whiteness")),
            "ccf": {
                str(scale): {"lags": group["lag"].to_numpy(), "values": group["CCF"].to_numpy()}
                for scale, group in ccf.groupby("scale", sort=False)
            },
            "ccf_n": fit_n,
            "ccf_bound": 1.96 / math.sqrt(fit_n) if fit_n else None,
            "gpac": {
                scale: {
                    "G": _gpac(self.artifacts.get_csv(f"bj_g_gpac_{scale}")),
                    "H": _gpac(self.artifacts.get_csv(f"bj_h_gpac_{scale}")),
                }
                for scale in ("raw", "log")
            },
            "impulse_response": {
                str(scale): {"lags": group["lag"].to_numpy(), "values": group["impulse"].to_numpy()}
                for scale, group in self.artifacts.get_csv("bj_impulse").groupby("scale", sort=False)
            },
            "fits": _records(self.artifacts.get_csv("bj_fit_diagnostics")),
            "parameters": _records(self.artifacts.get_csv("bj_parameters")),
            "residual_tests": _records(self.artifacts.get_csv("bj_residual_tests")),
            "candidates": _records(self.artifacts.get_csv("bj_candidates")),
            "sources": ["box_jenkins/"],
        }

    def bj_innovations(self, scale: str) -> dict[str, object]:
        if scale not in {"raw", "log"}:
            raise ApiError("Unknown scale.", code="bad_request", details={"scales": ["raw", "log"]})
        return self._cached(("bj_innovations", scale), lambda: self._bj_innovations(scale))

    def _bj_innovations(self, scale: str) -> dict[str, object]:
        summary = self.artifacts.get_json("bj_summary")
        model = ((summary.get("scales") or {}).get(scale) or {}).get("retained_for_comparison") or BJ_RETAINED
        table = self.artifacts.get_csv("bj_innovations")
        subset = table[(table["scale"] == scale) & (table["model"] == model)]
        if subset.empty:
            raise ArtifactUnavailable("bj_innovations")
        splits = {}
        for split in ("fit", "validation"):
            part = subset[subset["split"] == split].sort_values("minute")
            values = part["innovation"].to_numpy(dtype=float)
            alpha = part["input_prewhitened"].to_numpy(dtype=float)
            n = int(len(values))
            splits[split] = {
                "n": n,
                "start": iso_utc(part["minute"].iloc[0]) if n else None,
                "step_seconds": 60,
                "values": values,
                "acf": _acf(values, RESIDUAL_ACF_LAGS) if n > RESIDUAL_ACF_LAGS else [],
                "ccf": _ccf(values, alpha, RESIDUAL_ACF_LAGS) if n > RESIDUAL_ACF_LAGS else [],
                "bound": 1.96 / math.sqrt(n) if n else None,
            }
        return {
            "scale": scale,
            "model": model,
            "unit": "standardized first difference of generated tokens",
            "note": (
                "Conditional innovations use the observed contemporaneous input. Operational forecasts "
                "must predict that input, so these are not operational forecast errors."
            ),
            "fit": splits["fit"],
            "validation": splits["validation"],
            "ccf_lags": list(range(-RESIDUAL_ACF_LAGS, RESIDUAL_ACF_LAGS + 1)),
            "source": "box_jenkins/conditional_innovations.csv",
        }

    # Helpers ---------------------------------------------------------------

    def _check_minutes(self, table: pd.DataFrame, label: str) -> None:
        frame = self.dataset.frame
        if len(table) != len(frame) or not table["minute"].reset_index(drop=True).equals(
            frame["minute"].reset_index(drop=True)
        ):
            raise ApiError(
                f"The {label} artifact is not aligned with the dataset minutes.",
                status=500,
                code="invalid_artifact",
            )


def _acf(values: np.ndarray, lags: int) -> list[float]:
    """Script 12 convention: mean-removed, divided by the lag-0 sum of squares."""
    x = np.asarray(values, dtype=float) - float(np.mean(values))
    denominator = float(x @ x)
    if denominator <= 0:
        return []
    return [float(x[k:] @ x[: len(x) - k] / denominator) for k in range(1, lags + 1)]


def _ccf(e: np.ndarray, u: np.ndarray, lags: int) -> list[float]:
    """Script 11 convention: positive lags mean the input precedes the residual."""
    e = np.asarray(e, dtype=float) - float(np.mean(e))
    u = np.asarray(u, dtype=float) - float(np.mean(u))
    denominator = math.sqrt(float(e @ e) * float(u @ u))
    n = len(e)
    if denominator <= 0:
        return []
    return [
        float((e[k:] @ u[: n - k] if k >= 0 else e[: n + k] @ u[-k:]) / denominator)
        for k in range(-lags, lags + 1)
    ]


def _gpac(table: pd.DataFrame) -> dict[str, object]:
    columns = [str(k) for k in range(1, 8)]
    return {
        "rows": [int(j) for j in table["j"]],
        "columns": list(range(1, 8)),
        "values": table[columns].to_numpy(dtype=float),
    }


def _interval(row: dict[str, Any]) -> dict[str, object]:
    low = _float(row.get("CI_low"))
    high = _float(row.get("CI_high"))
    zero = row.get("zero_in_CI")
    return {
        "parameter": str(row["parameter"]),
        "estimate": float(row["estimate"]),
        "std_error": _float(row.get("std_error")),
        "ci_low": low,
        "ci_high": high,
        "zero_in_ci": _is_true(zero) if zero is not None else (low is not None and high is not None and low <= 0 <= high),
        "reliable": _is_true(row["CI_reliable_local"]) if "CI_reliable_local" in row else None,
    }


def _matrix(frame: pd.DataFrame, left: str, right: str) -> dict[str, object]:
    names: list[str] = []
    for name in list(frame[left]) + list(frame[right]):
        if str(name) not in names:
            names.append(str(name))
    values = np.full((len(names), len(names)), np.nan)
    for row in frame.to_dict(orient="records"):
        values[names.index(str(row[left])), names.index(str(row[right]))] = float(row["covariance"])
    return {"parameters": names, "values": values}


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    return frame.to_dict(orient="records")


def _vector(value: object) -> list[float] | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return None
    return [float(item) for item in parsed] if isinstance(parsed, list) else None


def _kpss_relation(value: float | None) -> str | None:
    """statsmodels interpolates KPSS p-values inside a lookup table and clips at its edges."""
    if value is None:
        return None
    low, high = KPSS_TABLE_BOUNDS
    if math.isclose(value, low):
        return "at_most"
    if math.isclose(value, high):
        return "at_least"
    return "interpolated"


def _iso(value: object) -> str | None:
    if value is None:
        return None
    return iso_utc(pd.Timestamp(str(value)))


def _float(value: object) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _int(value: object) -> int | None:
    number = _float(value)
    return None if number is None else int(number)


def _is_true(value: object) -> bool:
    if isinstance(value, bool | np.bool_):
        return bool(value)
    return str(value).strip().lower() == "true"
