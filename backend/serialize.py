"""JSON-safe conversion for NumPy and pandas values."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd


def iso_utc(value: datetime | pd.Timestamp) -> str:
    """Format an aware timestamp as UTC ISO-8601 with a Z suffix."""
    stamp = pd.Timestamp(value)
    if stamp.tzinfo is None:
        raise ValueError("Timestamp is missing a timezone")
    stamp = stamp.tz_convert("UTC")
    return stamp.strftime("%Y-%m-%dT%H:%M:%SZ")


def json_ready(value: Any) -> Any:
    """Convert research values into finite JSON data.

    Non-finite floats become null. This never emits NaN or Infinity.
    """
    if value is None:
        return None
    if isinstance(value, bool | str):
        return value
    if isinstance(value, int) and not isinstance(value, bool):
        return int(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, datetime | pd.Timestamp):
        return iso_utc(value)
    if isinstance(value, dict):
        return {str(key): json_ready(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [json_ready(item) for item in value]
    if isinstance(value, np.ndarray):
        return json_ready(value.tolist())
    if value is pd.NaT:
        return None
    try:
        if pd.isna(value):
            return None
    except TypeError:
        pass
    raise TypeError(f"Cannot serialize {type(value).__name__}")
