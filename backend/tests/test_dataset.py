"""Processed series dimensions, partitions, and retrieval."""

import math

from backend.services.dataset import WORKLOAD_COLUMNS


def test_dimensions_and_partitions(client):
    response = client.get("/api/dataset")
    assert response.status_code == 200
    body = response.get_json()
    assert body["observation_count"] == 7200
    assert body["sampling_interval"] == "1 minute"
    assert body["timezone"] == "UTC"
    assert body["range"] == {
        "start": "2024-05-12T00:00:00Z",
        "end": "2024-05-16T23:59:00Z",
    }
    names = [item["name"] for item in body["variables"]]
    assert names == list(WORKLOAD_COLUMNS)
    partitions = body["partitions"]["estimation_validation_test"]
    assert partitions["initial_estimation"]["start_index"] == 0
    assert partitions["initial_estimation"]["end_index"] == 4319
    assert partitions["initial_estimation"]["observations"] == 4320
    assert partitions["initial_estimation"]["end"] == "2024-05-14T23:59:00Z"
    assert partitions["validation"]["start"] == "2024-05-15T00:00:00Z"
    assert partitions["validation"]["observations"] == 1440
    assert partitions["test"]["start"] == "2024-05-16T00:00:00Z"
    assert partitions["test"]["end"] == "2024-05-16T23:59:00Z"
    assert partitions["final_training_refit"]["observations"] == 5760
    holdout = body["partitions"]["chronological_80_20"]
    assert holdout["training"]["observations"] == 5760
    assert holdout["test"]["observations"] == 1440
    quality = body["quality"]
    assert quality["missing_values"] == 0
    assert quality["duplicate_timestamps"] == 0
    assert quality["nonfinite_values"] == 0
    assert quality["negative_values"] == 0
    assert quality["aggregate_identities_hold"] is True
    assert quality["uniform_one_minute"] is True
    text = response.get_data(as_text=True)
    assert "C:\\" not in text
    assert "ibrah" not in text
    assert "NaN" not in text
    assert "Infinity" not in text


def test_series_is_full_resolution_and_ordered(client):
    response = client.get(
        "/api/series",
        query_string={
            "start": "2024-05-12T00:00:00Z",
            "end": "2024-05-12T00:04:00Z",
            "columns": "total_generated_tokens,code_generated_tokens",
        },
    )
    assert response.status_code == 200
    body = response.get_json()
    assert body["resolution"]["method"] == "full_resolution"
    assert body["resolution"]["purpose"] == "full_series"
    assert body["resolution"]["observations_returned"] == 5
    stamps = [row["minute"] for row in body["observations"]]
    assert stamps == [
        "2024-05-12T00:00:00Z",
        "2024-05-12T00:01:00Z",
        "2024-05-12T00:02:00Z",
        "2024-05-12T00:03:00Z",
        "2024-05-12T00:04:00Z",
    ]


def test_series_count_matches_dataset(client):
    response = client.get(
        "/api/series",
        query_string={"columns": "total_generated_tokens"},
    )
    assert response.status_code == 200
    body = response.get_json()
    assert body["resolution"]["observations_available"] == 7200
    assert body["resolution"]["observations_returned"] == 7200
    assert body["resolution"]["method"] == "full_resolution"


def test_downsampling_is_explicitly_visual(client):
    response = client.get(
        "/api/series",
        query_string={"columns": "total_generated_tokens", "max_points": "10"},
    )
    assert response.status_code == 200
    resolution = response.get_json()["resolution"]
    assert resolution["method"] == "uniform_stride"
    assert resolution["purpose"] == "visualization_only"
    assert resolution["observations_available"] == 7200
    assert resolution["observations_returned"] <= 10
    assert resolution["stride"] == math.ceil(7200 / 10)


def test_series_rejects_unknown_column_and_inverted_range(client):
    unknown = client.get("/api/series", query_string={"columns": "not_a_column"})
    assert unknown.status_code == 400
    assert unknown.get_json()["error"]["code"] == "unknown_column"
    inverted = client.get(
        "/api/series",
        query_string={
            "start": "2024-05-16T00:00:00Z",
            "end": "2024-05-15T00:00:00Z",
            "columns": "total_generated_tokens",
        },
    )
    assert inverted.status_code == 400
    assert inverted.get_json()["error"]["code"] == "invalid_timestamp"


def test_series_rejects_naive_timestamp(client):
    response = client.get(
        "/api/series",
        query_string={"start": "2024-05-15T00:00:00", "columns": "total_generated_tokens"},
    )
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "invalid_timestamp"
