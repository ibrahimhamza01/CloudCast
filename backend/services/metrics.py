"""Read published evaluation tables without mixing incompatible protocols."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pandas as pd

from backend.errors import ApiError, ArtifactUnavailable
from backend.services.artifacts import ArtifactStore
from backend.services.dataset import DatasetService
from backend.services.forecast import PUBLISHED_HORIZONS, SELECTED_MODEL

PROTOCOLS: dict[str, tuple[int, ...]] = {
    "strict_validation": (1, 15, 30, 60),
    "strict_test_rolling": (1, 15, 30, 60),
    "fixed_origin_test": (1440,),
    "target_aligned_validation": (1, 15, 30, 60),
}

PROTOCOL_NOTES = {
    "strict_validation": (
        "Day 4 rolling endpoints scored with Days 1-3 coefficients. "
        "The first origin is the last minute of Day 3. "
        "This is the design that selected the model at horizon 15."
    ),
    "strict_test_rolling": (
        "Day 5 rolling endpoints. The first origin is 2024-05-15T23:59:00Z. "
        "Coefficients are the Days 1-4 refit and were not reselected on the test day."
    ),
    "fixed_origin_test": (
        "One origin at 2024-05-15T23:59:00Z and a 1,440-step path scored on Day 5. "
        "Not interchangeable with rolling-origin endpoints."
    ),
    "target_aligned_validation": (
        "Day 4 targets. Horizons longer than one minute include origins before "
        "the end of Day 3. This is not the strict validation design."
    ),
}

METRIC_KEYS = ("MAE", "MSE", "RMSE", "sMAPE", "Bias", "error_variance", "negative_predictions")


class MetricsService:
    """Serve saved metrics with their source files attached."""

    def __init__(self, artifacts: ArtifactStore, dataset: DatasetService) -> None:
        self.artifacts = artifacts
        self.dataset = dataset

    def comparison(self, protocol: str, horizon: int) -> dict[str, object]:
        if protocol not in PROTOCOLS:
            raise ApiError(
                "Unknown evaluation protocol.",
                code="bad_request",
                details={"protocols": list(PROTOCOLS)},
            )
        allowed = PROTOCOLS[protocol]
        if horizon not in allowed:
            raise ApiError(
                "This horizon was not published for the requested protocol.",
                code="bad_request",
                details={"protocol": protocol, "horizons": list(allowed)},
            )
        loaders: dict[str, Callable[[int], list[dict[str, object]]]] = {
            "strict_validation": self._strict_validation,
            "strict_test_rolling": self._strict_test,
            "fixed_origin_test": self._fixed_test,
            "target_aligned_validation": self._target_aligned,
        }
        rows, unavailable = loaders[protocol](horizon)
        if not rows and unavailable:
            raise ApiError(
                "Comparison artifacts for this protocol are not available.",
                status=503,
                code="artifact_unavailable",
                details={"artifacts": unavailable},
            )
        return {
            "protocol": protocol,
            "horizon": horizon,
            "ranked": False,
            "selection_horizon": 15,
            "selection_model": SELECTED_MODEL,
            "selection_scale": "raw",
            "note": PROTOCOL_NOTES[protocol],
            "unavailable_sources": unavailable,
            "rows": rows,
        }

    def overview(self) -> dict[str, object]:
        summary = self.dataset.summary()
        target = summary["target"]
        composition = summary["composition"]
        unavailable: list[str] = []
        notes: list[str] = []
        limitations = [
            "Prediction intervals were not produced. Parameter confidence intervals are a separate object.",
            "Historical series and forecasts replay the May 2024 trace. They are not live Azure telemetry.",
            "The selected model is the strict 15-minute validation winner. It is not a winner at every horizon.",
        ]

        selection = self._optional_json("forecast_summary", unavailable)
        test_metrics = self._optional_csv("test_metrics", unavailable)
        improvements = self._optional_csv("baseline_improvements", unavailable)
        hstep = self._optional_json("hstep_summary", unavailable)
        whiteness = self._optional_csv("whiteness", unavailable)

        selection_block = None
        if selection is not None:
            notes.extend(str(item) for item in selection.get("notes", []))
            selection_block = {
                "model": selection["selected_model"],
                "scale": selection["selected_scale"],
                "criterion": selection["selection_rule"],
                "selection_horizon": 15,
                "primary_validation_rmse": float(selection["validation_RMSE"]),
                "validation_baseline": selection["best_baseline"],
                "validation_baseline_rmse": float(selection["best_baseline_RMSE"]),
                "validation_improvement_percent": float(selection["improvement_percent"]),
                "source": "forecast_function/summary.json",
            }

        performance = None
        if test_metrics is not None and improvements is not None:
            performance = _test_performance(test_metrics, improvements)
            for item in performance["reference_comparisons"]:
                if float(item["improvement_percent"]) < 0:
                    limitations.append(
                        f"At the {item['horizon']}-minute {item['mode']} horizon, "
                        f"RMSE improvement versus {item['baseline']} is "
                        f"{float(item['improvement_percent']):.4f} percent."
                    )

        if hstep is not None:
            notes.extend(str(item) for item in hstep.get("notes", []))
            if hstep.get("selection_on_test") is False:
                limitations.append("The test day was not used to reselect the model.")
            if hstep.get("refit_on_test") is False:
                limitations.append("Coefficients were not refit on the test day.")

        whiteness_block = None
        if whiteness is not None:
            whiteness_block = _whiteness(whiteness)
            if whiteness_block["whiteness_rejected"]:
                limitations.append(
                    "Residual whiteness is rejected for the selected raw SARIMA "
                    "on the reported Q tests."
                )

        return {
            "observation_count": summary["observation_count"],
            "period": summary["range"],
            "mean_generated_tokens": target["mean"],
            "peak_generated_tokens": target["peak"],
            "peak_at": target["peak_at"],
            "unit": target["unit"],
            "composition": composition,
            "partitions": summary["partitions"],
            "selection": selection_block,
            "test_performance": performance,
            "whiteness": whiteness_block,
            "published_evaluation_horizons": list(PUBLISHED_HORIZONS),
            "limitations": limitations,
            "research_notes": notes,
            "unavailable": unavailable,
            "live_telemetry": False,
        }

    def _strict_validation(self, horizon: int) -> tuple[list[dict[str, object]], list[str]]:
        rows: list[dict[str, object]] = []
        unavailable: list[str] = []
        official = self._optional_csv("validation_metrics", unavailable)
        if official is not None:
            subset = official[official["horizon"] == horizon]
            for record in subset.to_dict(orient="records"):
                rows.append(
                    _row(
                        model=str(record["model"]),
                        family=str(record["family"]),
                        scale=str(record["scale"]),
                        scale_inferred=False,
                        split="validation",
                        protocol="strict_validation",
                        horizon=horizon,
                        n=_int(record["n"]),
                        metrics=_metrics(record),
                        source="forecast_function/validation_metrics.csv",
                    )
                )
        earlier = self._optional_csv("lm_validation_metrics", unavailable)
        if earlier is not None:
            subset = earlier[(earlier["protocol"] == "rolling") & (earlier["horizon"] == horizon)]
            for record in subset.to_dict(orient="records"):
                scale = str(record["scale"])
                model = str(record["model"])
                rows.append(
                    _row(
                        model=model,
                        family=_family(model, scale),
                        scale=scale,
                        scale_inferred=False,
                        split="validation",
                        protocol="strict_validation",
                        horizon=horizon,
                        n=_int(record["n"]),
                        metrics=_metrics(record),
                        source="lm_estimation/validation_metrics.csv",
                    )
                )
        return rows, unavailable

    def _strict_test(self, horizon: int) -> tuple[list[dict[str, object]], list[str]]:
        rows: list[dict[str, object]] = []
        unavailable: list[str] = []
        official = self._optional_csv("test_metrics", unavailable)
        if official is not None:
            subset = official[(official["mode"] == "rolling") & (official["horizon"] == horizon)]
            rows.extend(
                _modeled_rows(
                    subset,
                    split="test",
                    protocol="strict_test_rolling",
                    horizon=horizon,
                    source="h_step_predictions/test_metrics.csv",
                    scale="raw",
                )
            )
        regression = self._optional_csv("mlr_test_metrics", unavailable)
        if regression is not None:
            subset = regression[regression["horizon"] == horizon]
            rows.extend(
                _modeled_rows(
                    subset,
                    split="test",
                    protocol="strict_test_rolling",
                    horizon=horizon,
                    source="multiple_linear_regression/test_metrics.csv",
                    scale="raw",
                )
            )
        baselines = self._optional_csv("base_rolling_metrics", unavailable)
        if baselines is not None:
            subset = baselines[(baselines["evaluation"] == "test") & (baselines["horizon"] == horizon)]
            rows.extend(
                _modeled_rows(
                    subset,
                    split="test",
                    protocol="strict_test_rolling",
                    horizon=horizon,
                    source="base_models/rolling_metrics.csv",
                    scale="raw",
                    family="Baseline",
                )
            )
        return rows, unavailable

    def _fixed_test(self, horizon: int) -> tuple[list[dict[str, object]], list[str]]:
        rows: list[dict[str, object]] = []
        unavailable: list[str] = []
        official = self._optional_csv("test_metrics", unavailable)
        if official is not None:
            subset = official[(official["mode"] == "fixed") & (official["horizon"] == horizon)]
            rows.extend(
                _modeled_rows(
                    subset,
                    split="test",
                    protocol="fixed_origin_test",
                    horizon=horizon,
                    source="h_step_predictions/test_metrics.csv",
                    scale="raw",
                )
            )
        baselines = self._optional_csv("base_fixed_metrics", unavailable)
        if baselines is not None:
            subset = baselines[(baselines["evaluation"] == "test") & (baselines["horizon"] == horizon)]
            rows.extend(
                _modeled_rows(
                    subset,
                    split="test",
                    protocol="fixed_origin_test",
                    horizon=horizon,
                    source="base_models/fixed_origin_metrics.csv",
                    scale="raw",
                    family="Baseline",
                )
            )
        holt = self._optional_csv("hw_metrics", unavailable)
        if holt is not None:
            summary = self._optional_json("hw_summary", unavailable)
            scored = None if summary is None else _int(summary.get("held_out_test_rows"))
            subset = holt[holt["evaluation"] == "test"]
            for record in subset.to_dict(orient="records"):
                model = str(record["model"])
                rows.append(
                    _row(
                        model=model,
                        family=_family(model, "raw"),
                        scale="raw",
                        scale_inferred=True,
                        split="test",
                        protocol="fixed_origin_test",
                        horizon=horizon,
                        n=scored,
                        metrics=_metrics(record),
                        source="holt_winters/metrics.csv",
                    )
                )
        return rows, unavailable

    def _target_aligned(self, horizon: int) -> tuple[list[dict[str, object]], list[str]]:
        rows: list[dict[str, object]] = []
        unavailable: list[str] = []
        baselines = self._optional_csv("base_rolling_metrics", unavailable)
        if baselines is not None:
            subset = baselines[
                (baselines["evaluation"] == "validation") & (baselines["horizon"] == horizon)
            ]
            rows.extend(
                _modeled_rows(
                    subset,
                    split="validation",
                    protocol="target_aligned_validation",
                    horizon=horizon,
                    source="base_models/rolling_metrics.csv",
                    scale="raw",
                    family="Baseline",
                )
            )
        features = self._optional_csv("feature_validation", unavailable)
        if features is not None:
            subset = features[features["horizon"] == horizon]
            for record in subset.to_dict(orient="records"):
                model = str(record["model"])
                rows.append(
                    _row(
                        model=model,
                        family=_family(model, "raw"),
                        scale="raw",
                        scale_inferred=True,
                        split="validation",
                        protocol="target_aligned_validation",
                        horizon=horizon,
                        n=_int(record["n_validation"]),
                        metrics=_metrics(record),
                        source="feature_selection/validation_metrics.csv",
                        details={"n_features": _int(record.get("n_features")), "n_fit": _int(record.get("n_fit"))},
                    )
                )
        return rows, unavailable

    def _optional_csv(self, key: str, unavailable: list[str]) -> pd.DataFrame | None:
        try:
            return self.artifacts.get_csv(key)
        except ArtifactUnavailable:
            unavailable.append(key)
            return None

    def _optional_json(self, key: str, unavailable: list[str]) -> dict[str, Any] | None:
        try:
            return self.artifacts.get_json(key)
        except ArtifactUnavailable:
            unavailable.append(key)
            return None


def _test_performance(metrics: pd.DataFrame, improvements: pd.DataFrame) -> dict[str, object]:
    references = improvements[
        improvements["validation_selected_reference"].map(_is_true)
        & (improvements["mode"].isin(["rolling", "fixed"]))
    ].sort_values(["mode", "horizon"])
    comparisons = []
    for record in references.to_dict(orient="records"):
        comparisons.append(
            {
                "mode": str(record["mode"]),
                "horizon": int(record["horizon"]),
                "n": _int(record["n"]),
                "baseline": str(record["baseline"]),
                "baseline_rmse": float(record["baseline_RMSE"]),
                "sarima_rmse": float(record["SARIMA_RMSE"]),
                "improvement_percent": float(record["improvement_percent"]),
                "source": "h_step_predictions/baseline_improvements.csv",
            }
        )
    primary = next(
        (item for item in comparisons if item["mode"] == "rolling" and item["horizon"] == 15),
        None,
    )
    sarima = metrics[
        (metrics["mode"] == "rolling")
        & (metrics["horizon"] == 15)
        & (metrics["model"] == SELECTED_MODEL)
    ]
    primary_rmse = None if sarima.empty else float(sarima.iloc[0]["RMSE"])
    return {
        "primary_horizon": 15,
        "primary_test_rmse": primary_rmse,
        "reference_baseline": None if primary is None else primary["baseline"],
        "reference_baseline_rmse": None if primary is None else primary["baseline_rmse"],
        "improvement_percent": None if primary is None else primary["improvement_percent"],
        "reference_comparisons": comparisons,
        "sources": [
            "h_step_predictions/test_metrics.csv",
            "h_step_predictions/baseline_improvements.csv",
        ],
    }


def _whiteness(frame: pd.DataFrame) -> dict[str, object]:
    subset = frame[
        (frame["scale"] == "raw")
        & (frame["model"] == SELECTED_MODEL)
        & (frame["variant"] == "original")
    ]
    tests = []
    rejected = False
    for record in subset.to_dict(orient="records"):
        q_value = float(record["Q_p"])
        if q_value < 0.05:
            rejected = True
        tests.append(
            {
                "series": str(record["series"]),
                "lag": int(record["lag"]),
                "Q_p": q_value,
                "LB_p": float(record["LB_p"]),
            }
        )
    return {
        "model": SELECTED_MODEL,
        "scale": "raw",
        "variant": "original",
        "whiteness_rejected": rejected,
        "threshold": 0.05,
        "tests": tests,
        "source": "residual_diagnostics/whiteness_tests.csv",
    }


def _modeled_rows(
    frame: pd.DataFrame,
    split: str,
    protocol: str,
    horizon: int,
    source: str,
    scale: str,
    family: str | None = None,
) -> list[dict[str, object]]:
    rows = []
    for record in frame.to_dict(orient="records"):
        model = str(record["model"])
        rows.append(
            _row(
                model=model,
                family=family or _family(model, scale),
                scale=scale,
                scale_inferred=True,
                split=split,
                protocol=protocol,
                horizon=horizon,
                n=_int(record.get("n")),
                metrics=_metrics(record),
                source=source,
            )
        )
    return rows


def _row(
    model: str,
    family: str,
    scale: str,
    scale_inferred: bool,
    split: str,
    protocol: str,
    horizon: int,
    n: int | None,
    metrics: dict[str, float | int | None],
    source: str,
    details: dict[str, object] | None = None,
) -> dict[str, object]:
    return {
        "model": model,
        "display_name": model,
        "family": family,
        "scale": scale,
        "scale_inferred": scale_inferred,
        "split": split,
        "protocol": protocol,
        "horizon": horizon,
        "n": n,
        "metrics": metrics,
        "selected": model == SELECTED_MODEL and scale == "raw",
        "source": source,
        "details": details or {},
    }


def _metrics(record: dict[str, Any]) -> dict[str, float | int | None]:
    aliases = {
        "MAE": "MAE",
        "MSE": "MSE",
        "RMSE": "RMSE",
        "sMAPE": "sMAPE",
        "Bias": "Bias",
        "error_variance": "error_variance",
        "negative_predictions": "negative_predictions",
    }
    values: dict[str, float | int | None] = {}
    for key, column in aliases.items():
        raw = record.get(column)
        if raw is None or (isinstance(raw, float) and pd.isna(raw)) or pd.isna(raw):
            values[key] = None
            continue
        if key in {"negative_predictions"}:
            values[key] = int(raw)
        else:
            values[key] = float(raw)
    return {key: values[key] for key in METRIC_KEYS}


def _family(model: str, scale: str) -> str:
    if scale == "baseline":
        return "Baseline"
    if model.startswith("SARIMA"):
        return "SARIMA"
    if model.startswith("ARIMA"):
        return "ARIMA"
    if model.startswith("BJ"):
        return "BJ"
    if model.startswith("OLS"):
        return "Regression"
    if "Holt-Winters" in model:
        return "Holt-Winters"
    return "Baseline"


def _int(value: object) -> int | None:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    try:
        if pd.isna(value):
            return None
    except TypeError:
        pass
    return int(value)


def _is_true(value: object) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() == "true"
