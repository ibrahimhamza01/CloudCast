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
        used_by=("GET /api/forecast/replay", "GET /api/forecast/replay/catalog"),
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
        ("horizon", "model", "n_validation", "MAE", "RMSE", "sMAPE"),
        used_by=("GET /api/comparison",),
    ),
    ArtifactSpec(
        "mlr_test_metrics",
        "outputs/multiple_linear_regression/test_metrics.csv",
        "csv",
        False,
        ("horizon", "model", "n", "MAE", "RMSE", "sMAPE", "Bias"),
        used_by=("GET /api/comparison",),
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
