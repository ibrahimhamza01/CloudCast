"""Windowed descriptive statistics and Pearson correlations."""

import math
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from backend.services.dataset import WORKLOAD_COLUMNS

ROOT = Path(__file__).resolve().parents[2]
DATASET = ROOT / "data" / "processed" / "azure_llm_one_minute.csv"
DESCRIPTION = ROOT / "outputs" / "dataset_description"


@pytest.fixture(scope="module")
def frame():
    data = pd.read_csv(DATASET)
    data["minute"] = pd.to_datetime(data["minute"], utc=True)
    return data


def _get(client, **params):
    return client.get("/api/dataset/statistics", query_string=params)


def test_default_window_is_full_dataset_and_matches_regression_values(client):
    response = _get(client)
    assert response.status_code == 200
    body = response.get_json()
    assert body["sample"] == {
        "kind": "full_dataset",
        "start": "2024-05-12T00:00:00Z",
        "end": "2024-05-16T23:59:00Z",
        "observations": 7200,
        "dataset_observations": 7200,
    }
    target = body["statistics"]["total_generated_tokens"]
    assert target["count"] == 7200
    assert target["mean"] == pytest.approx(344011.03, abs=0.01)
    assert target["std"] == pytest.approx(89222.27, abs=0.01)
    assert target["min"] == 135542
    assert target["max"] == 599883
    assert target["variance"] == pytest.approx(target["std"] ** 2, rel=1e-12)
    assert target["iqr"] == pytest.approx(target["p75"] - target["p25"])
    assert target["range"] == 599883 - 135542


@pytest.mark.skipif(not (DESCRIPTION / "descriptive_statistics.csv").is_file(), reason="research output absent")
def test_full_dataset_statistics_match_published_description(client):
    published = pd.read_csv(DESCRIPTION / "descriptive_statistics.csv", index_col=0)
    stats = _get(client).get_json()["statistics"]
    mapping = {"count": "count", "mean": "mean", "std": "std", "min": "min",
               "25%": "p25", "50%": "p50", "75%": "p75", "max": "max"}
    for name in WORKLOAD_COLUMNS:
        for source, key in mapping.items():
            assert stats[name][key] == pytest.approx(published.loc[name, source], rel=1e-12), (name, key)


@pytest.mark.skipif(not (DESCRIPTION / "pearson_correlation_matrix.csv").is_file(), reason="research output absent")
def test_full_dataset_correlation_matches_published_matrix(client):
    published = pd.read_csv(DESCRIPTION / "pearson_correlation_matrix.csv", index_col=0)
    correlation = _get(client).get_json()["correlation"]
    assert correlation["method"] == "pearson"
    assert correlation["columns"] == list(WORKLOAD_COLUMNS)
    expected = published.loc[list(WORKLOAD_COLUMNS), list(WORKLOAD_COLUMNS)].to_numpy()
    assert np.allclose(np.array(correlation["matrix"], dtype=float), expected, rtol=0, atol=1e-12)


@pytest.mark.parametrize(
    ("start", "end", "observations"),
    [
        ("2024-05-12T00:00:00Z", "2024-05-14T23:59:00Z", 4320),
        ("2024-05-15T00:00:00Z", "2024-05-15T23:59:00Z", 1440),
        ("2024-05-16T00:00:00Z", "2024-05-16T23:59:00Z", 1440),
        ("2024-05-12T00:00:00Z", "2024-05-15T23:59:00Z", 5760),
        ("2024-05-13T06:30:00Z", "2024-05-13T09:14:00Z", 165),
    ],
)
def test_filtered_window_matches_direct_pandas(client, frame, start, end, observations):
    body = _get(client, start=start, end=end).get_json()
    assert body["sample"]["kind"] == "filtered"
    assert body["sample"]["observations"] == observations
    assert body["sample"]["start"] == start
    assert body["sample"]["end"] == end
    window = frame[(frame["minute"] >= pd.Timestamp(start)) & (frame["minute"] <= pd.Timestamp(end))]
    assert len(window) == observations
    for name in WORKLOAD_COLUMNS:
        values = window[name].astype(float)
        stats = body["statistics"][name]
        assert stats["count"] == observations
        assert stats["mean"] == pytest.approx(values.mean(), rel=1e-12)
        assert stats["std"] == pytest.approx(values.std(ddof=1), rel=1e-12)
        assert stats["p25"] == pytest.approx(values.quantile(0.25), rel=1e-12)
        assert stats["p50"] == pytest.approx(values.median(), rel=1e-12)
        assert stats["sum"] == pytest.approx(values.sum(), rel=1e-12)
    expected = window[list(WORKLOAD_COLUMNS)].astype(float).corr(method="pearson").to_numpy()
    assert np.allclose(np.array(body["correlation"]["matrix"], dtype=float), expected, rtol=0, atol=1e-12)


def test_single_minute_leaves_dispersion_and_correlation_undefined(client):
    response = _get(client, start="2024-05-14T12:00:00Z", end="2024-05-14T12:00:00Z")
    assert response.status_code == 200
    text = response.get_data(as_text=True)
    assert "NaN" not in text and "Infinity" not in text
    body = response.get_json()
    assert body["sample"]["observations"] == 1
    stats = body["statistics"]["total_generated_tokens"]
    assert stats["count"] == 1
    assert stats["mean"] == stats["min"] == stats["max"] == stats["p50"]
    assert stats["std"] is None
    assert stats["variance"] is None
    assert stats["cv"] is None
    assert all(value is None for row in body["correlation"]["matrix"] for value in row)


def test_constant_window_yields_null_correlation_without_nan(services):
    dataset = services.dataset
    original = dataset.frame
    constant = original.copy()
    constant["code_request_count"] = 7
    dataset.frame = constant
    try:
        body = dataset.statistics(None, None)
    finally:
        dataset.frame = original
    index = list(WORKLOAD_COLUMNS).index("code_request_count")
    row = body["correlation"]["matrix"][index]
    assert all(value is None for value in row)
    assert body["statistics"]["code_request_count"]["std"] == 0
    other = body["correlation"]["matrix"][index + 1]
    assert other[index] is None
    assert all(value is None or math.isfinite(value) for line in body["correlation"]["matrix"] for value in line)


def test_statistics_rejects_invalid_windows(client):
    inverted = _get(client, start="2024-05-16T00:00:00Z", end="2024-05-15T00:00:00Z")
    assert inverted.status_code == 400
    assert inverted.get_json()["error"]["code"] == "invalid_timestamp"
    outside = _get(client, start="2024-05-11T23:00:00Z", end="2024-05-12T03:00:00Z")
    assert outside.status_code == 400
    assert outside.get_json()["error"]["code"] == "out_of_range"
    late = _get(client, end="2024-05-17T00:00:00Z")
    assert late.status_code == 400
    assert late.get_json()["error"]["code"] == "out_of_range"
    naive = _get(client, start="2024-05-15T00:00:00")
    assert naive.status_code == 400
    assert naive.get_json()["error"]["code"] == "invalid_timestamp"
    seconds = _get(client, start="2024-05-15T00:00:30Z")
    assert seconds.status_code == 400
    assert seconds.get_json()["error"]["code"] == "invalid_timestamp"


def test_statistics_accepts_offset_timezones(client):
    body = _get(client, start="2024-05-15T02:00:00+02:00", end="2024-05-15T01:59:00Z").get_json()
    assert body["sample"]["start"] == "2024-05-15T00:00:00Z"
    assert body["sample"]["observations"] == 120


def test_statistics_response_exposes_no_paths(client):
    text = _get(client).get_data(as_text=True)
    assert "C:\\" not in text
    assert "ibrah" not in text
    assert ".csv" not in text
