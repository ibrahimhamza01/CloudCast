"""Call the existing SARIMA forecast function without refitting it."""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from backend.config import Config
from backend.errors import ApiError, NotReady
from backend.serialize import iso_utc
from backend.services.artifacts import ArtifactStore
from backend.services.dataset import DatasetService, parse_timestamp

SELECTED_MODEL = "SARIMA(0,1,1)(1,0,0)[1440]"
SEASON = 1440
PUBLISHED_HORIZONS = (1, 15, 30, 60, 1440)
# Tolerance used by scripts/15_h_step_predictions.py.
FORECAST_RTOL = 1e-11
FORECAST_ATOL = 1e-6

OPERATIONAL_FIT = pd.Timestamp("2024-05-15T23:59:00Z")
VALIDATION_FIT = pd.Timestamp("2024-05-14T23:59:00Z")
VALIDATION_TARGET_START = pd.Timestamp("2024-05-15T00:00:00Z")
VALIDATION_TARGET_END = pd.Timestamp("2024-05-15T23:59:00Z")
PARAMETER_SETS = ("operational", "validation")

# File checks. Forecasting uses the artifact values, not these literals.
EXPECTED_OPERATIONAL = {
    "theta1": -0.728970533765328,
    "Phi1": 0.056778922970986974,
}
EXPECTED_VALIDATION = {
    "theta1": -0.715949193785503,
    "Phi1": 0.04190330452528544,
}
EXPECTED_SPEC = {"p": 0, "q": 1, "P": 1, "D": 0, "Q": 0, "s": SEASON}


class ForecastService:
    """Frozen research forecast states and one-origin paths."""

    def __init__(self, config: type[Config], artifacts: ArtifactStore, dataset: DatasetService) -> None:
        self.config = config
        self.artifacts = artifacts
        self.dataset = dataset
        self.ready = False
        self.problems: list[str] = []
        self._lm: Any = None
        self._forecast_function: Any = None
        self._operational_state: dict[str, Any] | None = None
        self._validation_state: dict[str, Any] | None = None
        self._operational_coefficients: dict[str, float] = {}
        self._validation_coefficients: dict[str, float] = {}
        self._coefficient_agreement: dict[str, float | bool] = {}
        self._replay_catalog: dict[str, object] | None = None

    def load(self) -> None:
        """Import scripts 10 and 13 once and validate the frozen states."""
        self.problems = []
        if not self.dataset.ready:
            self.ready = False
            self.problems.append("Processed dataset is not available.")
            return
        try:
            self._load_modules()
            self._load_states()
            self._check_published_forecast()
        except ApiError as exc:
            self.ready = False
            self.problems.append(exc.message)
            return
        except (OSError, ValueError, KeyError, TypeError):
            self.ready = False
            self.problems.append("Forecast artifacts could not be validated.")
            return
        self.ready = True

    def ensure_ready(self) -> None:
        if not self.ready:
            raise NotReady("Forecasting service is not ready.")

    def state_payload(self) -> dict[str, object]:
        self.ensure_ready()
        last = iso_utc(self.dataset.timestamp_at(len(self.dataset.target) - 1))
        return {
            "model": SELECTED_MODEL,
            "family": "SARIMA",
            "scale": "raw",
            "unit": "generated tokens/minute",
            "seasonal_period": SEASON,
            "specification": {"p": 0, "d": 1, "q": 1, "P": 1, "D": 0, "Q": 0, "s": SEASON},
            "drift": False,
            "clipping": False,
            "log_bias_correction": False,
            "prediction_intervals_available": False,
            "live_telemetry": False,
            "supported_horizons": {"minimum": 1, "maximum": SEASON},
            "published_evaluation_horizons": list(PUBLISHED_HORIZONS),
            "error_convention": "actual_minus_prediction",
            "single_origin_path_is_not_a_rolling_backtest": True,
            "parameter_sets": {
                "operational": self._parameter_block(
                    "operational",
                    self._operational_coefficients,
                    OPERATIONAL_FIT,
                    iso_utc(OPERATIONAL_FIT),
                    last,
                    (
                        "Origin is at or after the Days 1-4 refit endpoint and "
                        "at or before the last observed minute."
                    ),
                    None,
                    "forecast_function/forecast_state.json",
                ),
                "validation": self._parameter_block(
                    "validation",
                    self._validation_coefficients,
                    VALIDATION_FIT,
                    iso_utc(VALIDATION_FIT),
                    "2024-05-15T23:58:00Z",
                    (
                        "Origin is at or after the Days 1-3 estimation endpoint, "
                        "and every target from lead 1 through lead h falls on Day 4."
                    ),
                    {
                        "start": iso_utc(VALIDATION_TARGET_START),
                        "end": iso_utc(VALIDATION_TARGET_END),
                    },
                    "residual_diagnostics/retained_parameter_intervals.csv",
                ),
            },
            "coefficient_agreement": self._coefficient_agreement,
            "equation": {
                "difference": "(1 - Phi1*B^1440)*(1 - B)*y_t = (1 + theta1*B)*e_t",
                "level_forecast": (
                    "yhat(T+h) = y(T) + Phi1*(y(T+h-1440) - y(T-1440)) + theta1*e(T), "
                    "for integer h from 1 through 1440"
                ),
                "innovations": (
                    "Conditional innovations with zero presample values. "
                    "Point forecasts use the conditional expectation of zero for future innovations; "
                    "the realized future innovations are unknown."
                ),
            },
        }

    def forecast(self, origin: object, horizon: object, parameter_set: object) -> dict[str, object]:
        """Forecast from a sliced history. Actuals are joined afterwards."""
        self.ensure_ready()
        stamp = parse_timestamp(origin, "origin")
        lead_count = _parse_body_horizon(horizon)
        chosen = _parse_parameter_set(parameter_set)
        origin_index = self.dataset.index_for(stamp)
        self._enforce_policy(stamp, origin_index, lead_count, chosen)
        predictions = self.forecast_from_values(
            self.dataset.target, origin_index, lead_count, chosen
        )
        return self._payload(chosen, origin_index, predictions)

    def forecast_from_values(
        self,
        values: np.ndarray,
        origin_index: int,
        horizon: int,
        parameter_set: str,
    ) -> np.ndarray:
        """Run the research function on values[:origin_index + 1].

        The publication-window policy is applied by ``forecast``. This method
        always discards observations after the origin, including on an
        in-memory copy used by leakage tests.
        """
        self.ensure_ready()
        if parameter_set not in PARAMETER_SETS:
            raise ApiError("Unsupported parameter set.", code="invalid_parameter_set")
        if origin_index < 0 or origin_index >= len(values):
            raise ApiError("Origin is outside the supplied series.", code="invalid_origin")
        prefix = np.ascontiguousarray(values[: origin_index + 1], dtype=np.float64)
        state = self._state_for(parameter_set)
        try:
            raw = self._forecast_function(prefix, int(horizon), state, self._lm)
        except ValueError as exc:
            raise ApiError(str(exc), code="invalid_origin") from exc
        result = np.asarray(raw, dtype=np.float64)
        if result.shape != (horizon,) or not np.isfinite(result).all():
            raise ApiError(
                "Forecast function returned an unusable path.",
                status=500,
                code="forecast_failed",
            )
        return result

    def published(self) -> dict[str, object]:
        """Return the saved 1,440-step path and join Day 5 actuals."""
        self.ensure_ready()
        frame = self.artifacts.get_csv("published_forecast")
        origin = iso_utc(frame["origin_minute"].iloc[0])
        points = []
        for row in frame.itertuples(index=False):
            target = iso_utc(row.target_minute)
            actual = self._actual_at(target)
            prediction = float(row.prediction)
            points.append(
                {
                    "lead": int(row.lead),
                    "target": target,
                    "prediction": prediction,
                    "actual": actual,
                    "error": None if actual is None else actual - prediction,
                }
            )
        return {
            "model": SELECTED_MODEL,
            "scale": "raw",
            "unit": "generated tokens/minute",
            "parameter_set": "operational",
            "origin": origin,
            "horizon": len(points),
            "fit_through": iso_utc(OPERATIONAL_FIT),
            "source": "forecast_function/future_forecast.csv",
            "predictions_recomputed": False,
            "live_telemetry": False,
            "forecast_label": _label(points),
            "actual_availability": _availability(points),
            "error_convention": "actual_minus_prediction",
            "points": points,
        }

    def replay(self, split: str, horizon: int, model: str, scale: str | None) -> dict[str, object]:
        """Serve an official rolling-origin endpoint table. This is not one path."""
        self.ensure_ready()
        if split == "validation":
            frame = self.artifacts.get_csv("validation_forecasts")
            protocol = "strict_validation"
            subset = frame[(frame["horizon"] == horizon) & (frame["model"] == model)]
            if scale is None:
                scales = subset["scale"].unique().tolist()
                if len(scales) > 1:
                    raise ApiError(
                        "scale is required because this model was saved on more than one scale.",
                        code="bad_request",
                        details={"scales": sorted(str(item) for item in scales)},
                    )
                scale = str(scales[0]) if scales else "raw"
            subset = subset[subset["scale"] == scale]
        elif split == "test":
            frame = self.artifacts.get_csv("test_forecasts")
            protocol = "strict_test_rolling"
            if scale not in (None, "raw"):
                raise ApiError(
                    "The Day 5 rolling artifact does not contain this scale.",
                    code="bad_request",
                )
            scale = "raw"
            subset = frame[
                (frame["mode"] == "rolling")
                & (frame["horizon"] == horizon)
                & (frame["model"] == model)
            ]
            if "lead" in subset.columns:
                subset = subset[subset["lead"] == horizon]
        else:
            raise ApiError(
                "split must be 'validation' or 'test'.",
                code="bad_request",
                details={"split": ["validation", "test"]},
            )
        if subset.empty:
            raise ApiError(
                "No official rolling forecast matches this split, horizon, and model.",
                code="not_found",
                status=404,
            )
        subset = subset.sort_values("origin_minute")
        points = []
        for row in subset.itertuples(index=False):
            actual = float(row.actual)
            prediction = float(row.prediction)
            lead = int(round((row.target_minute - row.origin_minute).total_seconds() / 60))
            points.append(
                {
                    "origin": iso_utc(row.origin_minute),
                    "target": iso_utc(row.target_minute),
                    "lead": lead,
                    "actual": actual,
                    "prediction": prediction,
                    "error": actual - prediction,
                }
            )
        return {
            "design": "rolling_origin_endpoint",
            "single_origin_path": False,
            "live_telemetry": False,
            "split": split,
            "protocol": protocol,
            "horizon": horizon,
            "model": model,
            "scale": scale,
            "n": len(points),
            "error_convention": "actual_minus_prediction",
            "source": (
                "forecast_function/validation_forecasts.csv"
                if split == "validation"
                else "h_step_predictions/test_forecasts.csv"
            ),
            "points": points,
        }

    def replay_catalog(self) -> dict[str, object]:
        """Models and horizons that have saved rolling-origin forecast rows.

        Fixed-origin paths are excluded. Callers should use the published
        forecast for the 1,440-step experiment.
        """
        self.ensure_ready()
        if self._replay_catalog is None:
            self._replay_catalog = self._build_replay_catalog()
        return self._replay_catalog

    def _build_replay_catalog(self) -> dict[str, object]:
        options: list[dict[str, object]] = []
        test = self.artifacts.get_csv("test_forecasts")
        rolling = test.loc[test["mode"] == "rolling"]
        if "lead" in rolling.columns:
            rolling = rolling.loc[rolling["lead"] == rolling["horizon"]]
        for (horizon, model), count in rolling.groupby(["horizon", "model"], sort=True).size().items():
            options.append(
                {
                    "split": "test",
                    "protocol": "strict_test_rolling",
                    "horizon": int(horizon),
                    "model": str(model),
                    "scale": "raw",
                    "n": int(count),
                    "selected": str(model) == SELECTED_MODEL,
                }
            )
        validation = self.artifacts.get_csv("validation_forecasts")
        grouped = validation.groupby(["horizon", "model", "scale"], sort=True).size()
        for (horizon, model, scale), count in grouped.items():
            options.append(
                {
                    "split": "validation",
                    "protocol": "strict_validation",
                    "horizon": int(horizon),
                    "model": str(model),
                    "scale": str(scale),
                    "n": int(count),
                    "selected": str(model) == SELECTED_MODEL and str(scale) == "raw",
                }
            )
        options.sort(
            key=lambda item: (
                str(item["split"]),
                int(item["horizon"]),
                0 if item["selected"] else 1,
                str(item["scale"]),
                str(item["model"]),
            )
        )
        return {
            "design": "rolling_origin_endpoint",
            "live_telemetry": False,
            "fixed_origin_included": False,
            "options": options,
        }

    def _payload(
        self, parameter_set: str, origin_index: int, predictions: np.ndarray
    ) -> dict[str, object]:
        coefficients = (
            self._operational_coefficients
            if parameter_set == "operational"
            else self._validation_coefficients
        )
        fit = OPERATIONAL_FIT if parameter_set == "operational" else VALIDATION_FIT
        points = []
        for lead, prediction in enumerate(predictions, start=1):
            target_index = origin_index + lead
            if target_index < len(self.dataset.target):
                actual: float | None = float(self.dataset.target[target_index])
                target = iso_utc(self.dataset.timestamp_at(target_index))
            else:
                actual = None
                target = iso_utc(
                    self.dataset.timestamp_at(origin_index) + pd.offsets.Minute(int(lead))
                )
            points.append(
                {
                    "lead": lead,
                    "target": target,
                    "prediction": float(prediction),
                    "actual": actual,
                    "error": None if actual is None else actual - float(prediction),
                }
            )
        return {
            "model": SELECTED_MODEL,
            "scale": "raw",
            "unit": "generated tokens/minute",
            "origin": iso_utc(self.dataset.timestamp_at(origin_index)),
            "horizon": int(len(predictions)),
            "fit_through": iso_utc(fit),
            "parameter_set": parameter_set,
            "coefficients": dict(coefficients),
            "seasonal_period": SEASON,
            "published_evaluation_horizon": len(predictions) in PUBLISHED_HORIZONS,
            "actual_availability": _availability(points),
            "forecast_label": _label(points),
            "single_origin_path": True,
            "rolling_backtest": False,
            "live_telemetry": False,
            "error_convention": "actual_minus_prediction",
            "points": points,
        }

    def _enforce_policy(
        self, origin: pd.Timestamp, origin_index: int, horizon: int, parameter_set: str
    ) -> None:
        if parameter_set == "operational":
            if origin < OPERATIONAL_FIT:
                raise ApiError(
                    "Operational origin is before the Days 1-4 coefficient endpoint.",
                    code="origin_before_fit",
                    details={
                        "fit_through": iso_utc(OPERATIONAL_FIT),
                        "earliest_origin": iso_utc(OPERATIONAL_FIT),
                    },
                )
            return
        if origin < VALIDATION_FIT:
            raise ApiError(
                "Validation origin is before the Days 1-3 coefficient endpoint.",
                code="origin_before_fit",
                details={"fit_through": iso_utc(VALIDATION_FIT)},
            )
        target_index = origin_index + horizon
        if target_index >= len(self.dataset.target):
            raise ApiError(
                "Validation forecasts must stay inside the Day 4 validation period.",
                code="validation_window",
            )
        target = self.dataset.timestamp_at(target_index)
        first = self.dataset.timestamp_at(origin_index + 1)
        if first < VALIDATION_TARGET_START or target > VALIDATION_TARGET_END:
            raise ApiError(
                "Validation forecasts must keep every target timestamp on 2024-05-15.",
                code="validation_window",
                details={
                    "target_start": iso_utc(VALIDATION_TARGET_START),
                    "target_end": iso_utc(VALIDATION_TARGET_END),
                },
            )

    def _state_for(self, parameter_set: str) -> dict[str, Any]:
        state = self._operational_state if parameter_set == "operational" else self._validation_state
        if state is None:
            raise NotReady()
        return state

    def _actual_at(self, target: str) -> float | None:
        try:
            index = self.dataset.index_for(pd.Timestamp(target))
        except ApiError:
            return None
        return float(self.dataset.target[index])

    def _load_modules(self) -> None:
        if self._forecast_function is not None and self._lm is not None:
            return
        os.environ["MPLBACKEND"] = "Agg"
        import matplotlib

        matplotlib.use("Agg", force=True)
        scripts = self.config.SCRIPTS_DIR
        self._lm = _load_module("cloudcast_lm_api", scripts / "10_lm_estimation.py")
        forecast_module = _load_module("cloudcast_ff_api", scripts / "13_forecast_function.py")
        self._forecast_function = forecast_module.forecast_function

    def _load_states(self) -> None:
        saved = self.artifacts.get_json("forecast_state")
        spec = saved.get("spec")
        if (
            saved.get("family") != "SARIMA"
            or saved.get("scale") != "raw"
            or saved.get("model") != SELECTED_MODEL
            or spec != EXPECTED_SPEC
        ):
            raise ApiError(
                "Saved forecast state is not the selected raw SARIMA.",
                status=500,
                code="invalid_artifact",
            )
        names = tuple(self._lm.Spec(**spec).names)
        if names != ("theta1", "Phi1"):
            raise ApiError(
                "Research coefficient order is not theta1, Phi1.",
                status=500,
                code="invalid_artifact",
            )
        coefficients = [float(value) for value in saved["coefficients"]]
        if len(coefficients) != 2:
            raise ApiError("Saved forecast state has an unexpected coefficient count.", status=500, code="invalid_artifact")
        named = dict(zip(names, coefficients, strict=True))
        _require_close("Operational coefficients", named, EXPECTED_OPERATIONAL)
        fit_through = pd.Timestamp(saved["fit_through"])
        if fit_through.tzinfo is None or fit_through.tz_convert("UTC") != OPERATIONAL_FIT:
            raise ApiError(
                "Saved forecast state fit endpoint is not 2024-05-15T23:59:00Z.",
                status=500,
                code="invalid_artifact",
            )
        if int(saved.get("fit_rows", 0)) != 5760:
            raise ApiError("Saved forecast state fit length is not 5,760.", status=500, code="invalid_artifact")
        if iso_utc(self.dataset.timestamp_at(5759)) != iso_utc(OPERATIONAL_FIT):
            raise ApiError("Dataset endpoint does not match the operational fit.", status=500, code="invalid_artifact")
        self._operational_coefficients = named
        self._operational_state = saved

        retained = self._coefficient_map("retained_parameters", variant="original")
        estimated = self._coefficient_map("lm_parameters", variant=None)
        _require_close("Validation coefficients", retained, EXPECTED_VALIDATION)
        difference = max(abs(retained[name] - estimated[name]) for name in names)
        if difference > 1e-9:
            raise ApiError(
                "Days 1-3 parameter artifacts disagree.",
                status=500,
                code="invalid_artifact",
                details={"max_abs_difference": difference},
            )
        self._validation_coefficients = retained
        self._coefficient_agreement = {
            "max_abs_difference": difference,
            "agrees": True,
            "validation_source": "residual_diagnostics/retained_parameter_intervals.csv",
            "estimation_source": "lm_estimation/parameter_estimates.csv",
        }
        self._validation_state = {
            "family": "SARIMA",
            "scale": "raw",
            "model": SELECTED_MODEL,
            "spec": dict(EXPECTED_SPEC),
            "coefficients": [retained[name] for name in names],
        }

    def _coefficient_map(self, key: str, variant: str | None) -> dict[str, float]:
        frame = self.artifacts.get_csv(key)
        mask = (frame["scale"] == "raw") & (frame["model"] == SELECTED_MODEL)
        if variant is not None:
            mask &= frame["variant"] == variant
        rows = frame.loc[mask]
        found: dict[str, float] = {}
        for row in rows.itertuples(index=False):
            if row.parameter in found:
                raise ApiError(
                    "Parameter artifact contains duplicate coefficients.",
                    status=500,
                    code="invalid_artifact",
                )
            found[str(row.parameter)] = float(row.estimate)
        if set(found) < {"theta1", "Phi1"}:
            raise ApiError(
                "Parameter artifact is missing theta1 or Phi1.",
                status=500,
                code="invalid_artifact",
            )
        return {"theta1": found["theta1"], "Phi1": found["Phi1"]}

    def _check_published_forecast(self) -> None:
        frame = self.artifacts.get_csv("published_forecast")
        if len(frame) != SEASON:
            raise ApiError("Published forecast does not contain 1,440 steps.", status=500, code="invalid_artifact")
        origins = {iso_utc(value) for value in frame["origin_minute"]}
        if origins != {iso_utc(OPERATIONAL_FIT)}:
            raise ApiError(
                "Published forecast origin is not the operational fit endpoint.",
                status=500,
                code="invalid_artifact",
            )
        leads = frame["lead"].astype(int).to_numpy()
        if not np.array_equal(leads, np.arange(1, SEASON + 1)):
            raise ApiError("Published forecast leads are not 1 through 1,440.", status=500, code="invalid_artifact")

    def _parameter_block(
        self,
        name: str,
        coefficients: dict[str, float],
        fit: pd.Timestamp,
        origin_start: str,
        origin_end: str,
        rule: str,
        targets: dict[str, str] | None,
        source: str,
    ) -> dict[str, object]:
        block: dict[str, object] = {
            "name": name,
            "coefficients": {
                "theta1": coefficients["theta1"],
                "Phi1": coefficients["Phi1"],
            },
            "fit_through": iso_utc(fit),
            "legal_origins": {"start": origin_start, "end": origin_end, "rule": rule},
            "source": source,
        }
        if name == "operational":
            saved = self._operational_state or {}
            block["estimation_status"] = saved.get("status")
            block["local_interval_reliable"] = saved.get("CI_reliable_local")
            block["conditional_innovation_variance"] = saved.get("estimated_error_variance")
            block["conditional_innovation_variance_note"] = (
                "Variance of conditional one-step innovations on the differenced "
                "series after the seasonal burn-in. This is not a forecast-error variance "
                "and it is not a prediction interval."
            )
            block["n_effective"] = saved.get("n_effective")
        if targets is not None:
            block["target_window"] = targets
        return block


def _load_module(name: str, path: Path) -> Any:
    if name in sys.modules:
        return sys.modules[name]
    if not path.is_file():
        raise ApiError(
            f"Research module {path.name} is missing.",
            status=500,
            code="invalid_artifact",
        )
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ApiError(f"Research module {path.name} could not be loaded.", status=500, code="invalid_artifact")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def _require_close(label: str, actual: dict[str, float], expected: dict[str, float]) -> None:
    for name, value in expected.items():
        if not np.isclose(actual[name], value, rtol=0.0, atol=1e-12):
            raise ApiError(
                f"{label} do not match the audited values.",
                status=500,
                code="invalid_artifact",
                details={"parameter": name},
            )


def _parse_body_horizon(value: object) -> int:
    if type(value) is not int:
        raise ApiError(
            "horizon must be an integer from 1 through 1440.",
            code="invalid_horizon",
        )
    if value < 1 or value > SEASON:
        raise ApiError(
            "horizon must be an integer from 1 through 1440.",
            code="invalid_horizon",
            details={"minimum": 1, "maximum": SEASON},
        )
    return value


def _parse_parameter_set(value: object) -> str:
    if value not in PARAMETER_SETS:
        raise ApiError(
            "parameter_set must be 'operational' or 'validation'.",
            code="invalid_parameter_set",
            details={"parameter_set": list(PARAMETER_SETS)},
        )
    return str(value)


def _availability(points: list[dict[str, object]]) -> dict[str, object]:
    observed = sum(point["actual"] is not None for point in points)
    missing = len(points) - observed
    if observed == len(points):
        status = "complete"
    elif observed == 0:
        status = "none"
    else:
        status = "partial"
    return {
        "status": status,
        "observed_targets": observed,
        "unobserved_targets": missing,
    }


def _label(points: list[dict[str, object]]) -> str:
    status = _availability(points)["status"]
    if status == "complete":
        return "historical_forecast"
    if status == "none":
        return "beyond_observed_sample"
    return "partially_beyond_sample"
