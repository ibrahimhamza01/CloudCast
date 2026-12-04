"""Processed one-minute workload series and its research partitions."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from backend.errors import ApiError
from backend.serialize import iso_utc

WORKLOAD_COLUMNS: tuple[str, ...] = (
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
)

UNITS: dict[str, str] = {
    "code_request_count": "requests/minute",
    "conversation_request_count": "requests/minute",
    "code_context_tokens": "tokens/minute",
    "conversation_context_tokens": "tokens/minute",
    "code_generated_tokens": "generated tokens/minute",
    "conversation_generated_tokens": "generated tokens/minute",
    "total_request_count": "requests/minute",
    "total_context_tokens": "tokens/minute",
    "total_generated_tokens": "generated tokens/minute",
    "total_tokens": "tokens/minute",
}

TARGET = "total_generated_tokens"
EXPECTED_ROWS = 7200

# Research design, checked against the file rather than assumed after load.
BOUNDARIES: dict[int, str] = {
    0: "2024-05-12T00:00:00Z",
    4319: "2024-05-14T23:59:00Z",
    4320: "2024-05-15T00:00:00Z",
    5759: "2024-05-15T23:59:00Z",
    5760: "2024-05-16T00:00:00Z",
    7199: "2024-05-16T23:59:00Z",
}

_METADATA_ALLOWLIST = (
    "description",
    "sampling_frequency",
    "processed_rows",
    "output_sha256",
    "zero_request_minutes",
    "common_window_start",
    "common_window_end",
)


def _describe(values: pd.Series) -> dict[str, float | int]:
    return {
        "count": int(values.count()),
        "mean": float(values.mean()),
        "std": float(values.std(ddof=1)),
        "min": float(values.min()),
        "p25": float(values.quantile(0.25)),
        "p50": float(values.quantile(0.50)),
        "p75": float(values.quantile(0.75)),
        "max": float(values.max()),
    }


class DatasetService:
    """Load and validate the canonical one-minute series."""

    def __init__(self, path: Path, metadata_path: Path | None = None) -> None:
        self.path = path
        self.metadata_path = metadata_path
        self.ready = False
        self.problems: list[str] = []
        self.frame = pd.DataFrame()
        self.target = np.empty(0, dtype=np.float64)
        self._by_iso: dict[str, int] = {}

    def load(self) -> None:
        """Read the processed CSV and reject a series that fails the audit checks."""
        self.problems = []
        if not self.path.is_file():
            self.ready = False
            self.problems.append("Processed one-minute dataset is missing.")
            return
        frame = pd.read_csv(self.path)
        problems = self._validate(frame)
        if problems:
            self.ready = False
            self.problems = problems
            return
        frame["minute"] = pd.to_datetime(frame["minute"], utc=True)
        self.frame = frame
        self.target = frame[TARGET].to_numpy(dtype=np.float64, copy=True)
        self._by_iso = {iso_utc(stamp): index for index, stamp in enumerate(frame["minute"])}
        self.ready = True

    def index_for(self, stamp: pd.Timestamp) -> int:
        key = iso_utc(stamp)
        try:
            return self._by_iso[key]
        except KeyError as exc:
            raise ApiError(
                "Origin is not an observed minute in the dataset.",
                code="invalid_origin",
                details={"origin": key},
            ) from exc

    def timestamp_at(self, index: int) -> pd.Timestamp:
        return pd.Timestamp(self.frame["minute"].iloc[index])

    def summary(self) -> dict[str, object]:
        self._ensure_ready()
        frame = self.frame
        target = frame[TARGET]
        peak_at = int(target.idxmax())
        code_sum = float(frame["code_generated_tokens"].sum())
        conversation_sum = float(frame["conversation_generated_tokens"].sum())
        total_sum = float(target.sum())
        return {
            "source": (
                "Azure LLM Inference Trace 2024, code and conversation "
                "services aggregated to one-minute UTC intervals"
            ),
            "sampling_interval": "1 minute",
            "timezone": "UTC",
            "observation_count": int(len(frame)),
            "range": {
                "start": iso_utc(frame["minute"].iloc[0]),
                "end": iso_utc(frame["minute"].iloc[-1]),
            },
            "variables": [
                {"name": name, "unit": UNITS[name], "role": _role(name)} for name in WORKLOAD_COLUMNS
            ],
            "partitions": self.partitions(),
            "quality": self._quality(frame),
            "statistics": {name: _describe(frame[name]) for name in WORKLOAD_COLUMNS},
            "target": {
                "name": TARGET,
                "unit": UNITS[TARGET],
                "mean": float(target.mean()),
                "peak": float(target.max()),
                "peak_at": iso_utc(frame["minute"].iloc[peak_at]),
            },
            "composition": {
                "code_generated_tokens_sum": code_sum,
                "conversation_generated_tokens_sum": conversation_sum,
                "total_generated_tokens_sum": total_sum,
                "code_share": code_sum / total_sum,
                "conversation_share": conversation_sum / total_sum,
                "unit": "generated tokens",
            },
        }

    def partitions(self) -> dict[str, object]:
        self._ensure_ready()
        return {
            "estimation_validation_test": {
                "initial_estimation": self._window(0, 4319, "Days 1-3 parameter estimation"),
                "validation": self._window(4320, 5759, "Day 4 validation"),
                "test": self._window(5760, 7199, "Day 5 held-out test"),
                "final_training_refit": self._window(
                    0, 5759, "Days 1-4 refit of the selected specification"
                ),
            },
            "chronological_80_20": {
                "training": self._window(0, 5759, "First 80 percent of the series"),
                "test": self._window(5760, 7199, "Final 20 percent of the series"),
            },
        }

    def series(
        self,
        start: pd.Timestamp | None,
        end: pd.Timestamp | None,
        columns: list[str],
        max_points: int | None,
    ) -> dict[str, object]:
        """Return workload rows. Downsampling is visualization-only."""
        self._ensure_ready()
        unknown = [name for name in columns if name not in WORKLOAD_COLUMNS]
        if unknown:
            raise ApiError(
                "Unknown workload column.",
                code="unknown_column",
                details={"columns": unknown},
            )
        if len(columns) != len(set(columns)):
            raise ApiError("Duplicate column names are not accepted.", code="unknown_column")
        if not columns:
            raise ApiError("Select at least one workload column.", code="unknown_column")
        if start is not None and end is not None and start > end:
            raise ApiError("start must be at or before end.", code="invalid_timestamp")

        minutes = self.frame["minute"]
        mask = np.ones(len(self.frame), dtype=bool)
        if start is not None:
            mask &= minutes >= start
        if end is not None:
            mask &= minutes <= end
        selected = self.frame.loc[mask, ["minute", *columns]]
        available = int(len(selected))
        stride = 1
        method = "full_resolution"
        purpose = "full_series"
        if max_points is not None and available > max_points:
            stride = max(1, math.ceil(available / max_points))
            positions = list(range(0, available, stride))
            if positions[-1] != available - 1:
                if len(positions) < max_points:
                    positions.append(available - 1)
                else:
                    positions[-1] = available - 1
            selected = selected.iloc[positions]
            method = "uniform_stride"
            purpose = "visualization_only"

        observations = [
            {
                "minute": iso_utc(row.minute),
                **{name: _number(getattr(row, name)) for name in columns},
            }
            for row in selected.itertuples(index=False)
        ]
        return {
            "timezone": "UTC",
            "sampling_interval": "1 minute",
            "columns": columns,
            "units": {name: UNITS[name] for name in columns},
            "range": {
                "start": observations[0]["minute"] if observations else None,
                "end": observations[-1]["minute"] if observations else None,
            },
            "resolution": {
                "method": method,
                "purpose": purpose,
                "observations_available": available,
                "observations_returned": len(observations),
                "stride": stride,
            },
            "observations": observations,
        }

    def _ensure_ready(self) -> None:
        if not self.ready:
            raise ApiError(
                "Processed dataset is not available.",
                status=503,
                code="not_ready",
                details={"problems": self.problems},
            )

    def _window(self, start_index: int, end_index: int, role: str) -> dict[str, object]:
        return {
            "role": role,
            "start_index": start_index,
            "end_index": end_index,
            "observations": end_index - start_index + 1,
            "start": iso_utc(self.frame["minute"].iloc[start_index]),
            "end": iso_utc(self.frame["minute"].iloc[end_index]),
        }

    def _validate(self, frame: pd.DataFrame) -> list[str]:
        problems: list[str] = []
        missing = [column for column in ("minute", *WORKLOAD_COLUMNS) if column not in frame.columns]
        if missing:
            return [f"Dataset is missing columns: {', '.join(missing)}."]
        if len(frame) != EXPECTED_ROWS:
            problems.append(f"Expected {EXPECTED_ROWS} observations and found {len(frame)}.")
        minutes = pd.to_datetime(frame["minute"], utc=True, errors="coerce")
        if minutes.isna().any():
            problems.append("Dataset contains timestamps that are not valid UTC values.")
            return problems
        if minutes.duplicated().any():
            problems.append("Dataset timestamps are not unique.")
        if not minutes.is_monotonic_increasing:
            problems.append("Dataset timestamps are not in chronological order.")
        if len(minutes) > 1:
            step_seconds = minutes.diff().iloc[1:].dt.total_seconds()
            if not bool((step_seconds == 60).all()):
                problems.append("Dataset is not sampled at a uniform one-minute interval.")
        values = frame.loc[:, list(WORKLOAD_COLUMNS)].apply(pd.to_numeric, errors="coerce")
        if values.isna().any().any():
            problems.append("Dataset contains missing or non-numeric workload values.")
        elif not np.isfinite(values.to_numpy(dtype=np.float64)).all():
            problems.append("Dataset contains non-finite workload values.")
        elif (values < 0).any().any():
            problems.append("Dataset contains negative workload values.")
        else:
            identities = (
                values["total_request_count"]
                == values["code_request_count"] + values["conversation_request_count"]
            ) & (
                values["total_context_tokens"]
                == values["code_context_tokens"] + values["conversation_context_tokens"]
            ) & (
                values["total_generated_tokens"]
                == values["code_generated_tokens"] + values["conversation_generated_tokens"]
            ) & (
                values["total_tokens"]
                == values["total_context_tokens"] + values["total_generated_tokens"]
            )
            if not bool(identities.all()):
                problems.append("Aggregate workload identities do not hold for every minute.")
        if not problems and len(minutes) == EXPECTED_ROWS:
            for index, expected in BOUNDARIES.items():
                if iso_utc(minutes.iloc[index]) != expected:
                    problems.append("Dataset partition boundaries do not match the research calendar.")
                    break
        return problems

    def _quality(self, frame: pd.DataFrame) -> dict[str, object]:
        digest = hashlib.sha256(self.path.read_bytes()).hexdigest()
        quality: dict[str, object] = {
            "observations": int(len(frame)),
            "missing_values": 0,
            "duplicate_timestamps": 0,
            "nonfinite_values": 0,
            "negative_values": 0,
            "uniform_one_minute": True,
            "chronological": True,
            "aggregate_identities_hold": True,
            "content_sha256": digest,
        }
        metadata = _safe_metadata(self.metadata_path)
        if metadata and isinstance(metadata.get("output_sha256"), str):
            quality["metadata_sha256_matches"] = metadata["output_sha256"] == digest
        return quality


def _safe_metadata(path: Path | None) -> dict | None:
    """Read an allowlist of metadata fields. Absolute path fields are dropped."""
    if path is None or not path.is_file():
        return None
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        return None
    return {key: payload[key] for key in _METADATA_ALLOWLIST if key in payload}


def _role(name: str) -> str:
    if name == TARGET:
        return "forecast_target"
    if name.startswith("total_"):
        return "aggregate"
    if name.startswith("code_"):
        return "code_service"
    return "conversation_service"


def _number(value: object) -> int | float:
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        return float(value)
    if isinstance(value, int | float):
        return value
    return float(value)  # type: ignore[arg-type]


def parse_timestamp(value: object, field: str) -> pd.Timestamp:
    """Parse an explicit timezone and normalize it to UTC. Naive times are rejected."""
    if not isinstance(value, str) or not value.strip():
        raise ApiError(f"{field} must be an ISO-8601 timestamp.", code="invalid_timestamp")
    text = value.strip()
    if not _has_timezone(text):
        raise ApiError(
            f"{field} must include an explicit timezone.",
            code="invalid_timestamp",
            details={field: text},
        )
    try:
        stamp = pd.Timestamp(text)
    except (ValueError, TypeError) as exc:
        raise ApiError(f"{field} is not a valid timestamp.", code="invalid_timestamp") from exc
    if stamp.tzinfo is None:
        raise ApiError(f"{field} must include an explicit timezone.", code="invalid_timestamp")
    stamp = stamp.tz_convert("UTC")
    if stamp.second or stamp.microsecond or stamp.nanosecond:
        raise ApiError(
            f"{field} must be aligned to a whole minute.",
            code="invalid_timestamp",
            details={field: iso_utc(stamp)},
        )
    return stamp


def parse_query_int(value: str | None, field: str, minimum: int, maximum: int) -> int:
    if value is None or not value.isdecimal():
        raise ApiError(f"{field} must be an integer.", code="bad_request", details={"field": field})
    number = int(value)
    if number < minimum or number > maximum:
        raise ApiError(
            f"{field} must be between {minimum} and {maximum}.",
            code="bad_request",
            details={"field": field},
        )
    return number


def _has_timezone(text: str) -> bool:
    if text.endswith(("Z", "z")):
        return True
    if len(text) >= 6 and text[-6] in "+-" and text[-3] == ":":
        return True
    return len(text) >= 5 and text[-5] in "+-" and text[-4:].isdigit()
