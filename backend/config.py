"""Repository-relative configuration.

Paths are derived from this file so they do not depend on the process
working directory and do not use the absolute paths stored in the dataset
metadata.
"""

from __future__ import annotations

import os
from pathlib import Path

os.environ["MPLBACKEND"] = "Agg"


def _port(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise RuntimeError(f"{name} must be an integer") from exc
    if not 0 < value < 65536:
        raise RuntimeError(f"{name} must be between 1 and 65535")
    return value


class Config:
    """Settings for local development and a later single-container deploy."""

    ENV = os.environ.get("CLOUDCAST_ENV", "development")
    HOST = os.environ.get("HOST", "127.0.0.1")
    PORT = _port("PORT", 5000)
    MPLBACKEND = "Agg"

    REPO_ROOT = Path(__file__).resolve().parents[1]
    DATASET_PATH = REPO_ROOT / "data" / "processed" / "azure_llm_one_minute.csv"
    METADATA_PATH = REPO_ROOT / "data" / "processed" / "azure_llm_one_minute_metadata.json"
    OUTPUTS_ROOT = REPO_ROOT / "outputs"
    FORECAST_STATE_PATH = OUTPUTS_ROOT / "forecast_function" / "forecast_state.json"
    SCRIPTS_DIR = REPO_ROOT / "scripts"
    FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
