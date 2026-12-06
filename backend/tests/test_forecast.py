"""Forecast boundaries, leakage, and regression against saved predictions."""

from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from backend.services.forecast import FORECAST_ATOL, FORECAST_RTOL, SELECTED_MODEL

OPERATIONAL = {
    "origin": "2024-05-15T23:59:00Z",
    "horizon": 15,
    "parameter_set": "operational",
}


def _post(client, payload):
    return client.post("/api/forecast", json=payload)


def _official_predictions(services, relative):
    frame = pd.read_csv(services.forecast.config.REPO_ROOT / relative)
    return frame["prediction"].to_numpy(dtype=np.float64)


def test_golden_operational_path_matches_saved_forecast(services):
    official = _official_predictions(services, "outputs/forecast_function/future_forecast.csv")
    predicted = services.forecast.forecast_from_values(
        services.dataset.target, 5759, 1440, "operational"
    )
    np.testing.assert_allclose(predicted, official, rtol=FORECAST_RTOL, atol=FORECAST_ATOL)


def test_published_endpoint_preserves_the_saved_path(client, services):
    response = client.get("/api/forecast/published")
    assert response.status_code == 200
    body = response.get_json()
    official = _official_predictions(services, "outputs/forecast_function/future_forecast.csv")
    returned = np.array([point["prediction"] for point in body["points"]], dtype=np.float64)
    np.testing.assert_allclose(returned, official, rtol=FORECAST_RTOL, atol=FORECAST_ATOL)
    assert body["predictions_recomputed"] is False
    assert body["parameter_set"] == "operational"
    assert body["origin"] == "2024-05-15T23:59:00Z"
    assert body["horizon"] == 1440
    assert body["points"][0]["actual"] is not None
    assert body["error_convention"] == "actual_minus_prediction"
    assert body["forecast_label"] == "historical_forecast"


def test_http_horizon_1440_matches_golden_artifact(client, services):
    response = _post(
        client,
        {
            "origin": "2024-05-15T23:59:00Z",
            "horizon": 1440,
            "parameter_set": "operational",
        },
    )
    assert response.status_code == 200
    body = response.get_json()
    official = _official_predictions(services, "outputs/forecast_function/future_forecast.csv")
    returned = np.array([point["prediction"] for point in body["points"]], dtype=np.float64)
    np.testing.assert_allclose(returned, official, rtol=FORECAST_RTOL, atol=FORECAST_ATOL)
    assert body["published_evaluation_horizon"] is True
    assert body["rolling_backtest"] is False
    assert body["single_origin_path"] is True


def test_rolling_day5_endpoints_match_official_grid(services):
    frame = services.artifacts.get_csv("test_forecasts")
    for index in (5759, 6000, 7139):
        origin = services.dataset.timestamp_at(index)
        for horizon in (1, 15, 30, 60):
            predicted = services.forecast.forecast_from_values(
                services.dataset.target, index, horizon, "operational"
            )
            match = frame[
                (frame["mode"] == "rolling")
                & (frame["horizon"] == horizon)
                & (frame["lead"] == horizon)
                & (frame["model"] == SELECTED_MODEL)
                & (frame["origin_minute"] == origin)
            ]
            assert len(match) == 1
            np.testing.assert_allclose(
                predicted[-1],
                float(match.iloc[0]["prediction"]),
                rtol=FORECAST_RTOL,
                atol=FORECAST_ATOL,
            )


def test_validation_endpoints_match_day4_grid(services):
    frame = services.artifacts.get_csv("validation_forecasts")
    cases = (
        ("2024-05-14T23:59:00Z", 1),
        ("2024-05-14T23:59:00Z", 15),
        ("2024-05-14T23:59:00Z", 30),
        ("2024-05-14T23:59:00Z", 60),
        ("2024-05-15T12:00:00Z", 15),
        ("2024-05-15T23:58:00Z", 1),
    )
    for origin, horizon in cases:
        result = services.forecast.forecast(origin, horizon, "validation")
        stamp = pd.Timestamp(origin)
        match = frame[
            (frame["scale"] == "raw")
            & (frame["model"] == SELECTED_MODEL)
            & (frame["horizon"] == horizon)
            & (frame["origin_minute"] == stamp)
        ]
        assert len(match) == 1, (origin, horizon)
        np.testing.assert_allclose(
            result["points"][-1]["prediction"],
            float(match.iloc[0]["prediction"]),
            rtol=FORECAST_RTOL,
            atol=FORECAST_ATOL,
        )
        assert result["parameter_set"] == "validation"
        assert result["fit_through"] == "2024-05-14T23:59:00Z"


def test_replay_is_not_a_single_origin_path(client):
    response = client.get(
        "/api/forecast/replay",
        query_string={
            "split": "test",
            "horizon": "15",
            "model": SELECTED_MODEL,
        },
    )
    assert response.status_code == 200
    body = response.get_json()
    assert body["design"] == "rolling_origin_endpoint"
    assert body["single_origin_path"] is False
    assert body["protocol"] == "strict_test_rolling"
    assert body["n"] == 1426
    assert body["points"][0]["lead"] == 15
    assert body["points"][0]["origin"] == "2024-05-15T23:59:00Z"


def test_historical_partial_and_beyond_sample_labels(client):
    historical = _post(client, OPERATIONAL).get_json()
    assert historical["forecast_label"] == "historical_forecast"
    assert historical["actual_availability"]["status"] == "complete"
    point = historical["points"][0]
    assert point["error"] == point["actual"] - point["prediction"]

    partial = _post(
        client,
        {
            "origin": "2024-05-16T23:50:00Z",
            "horizon": 20,
            "parameter_set": "operational",
        },
    )
    assert partial.status_code == 200
    partial_body = partial.get_json()
    assert partial_body["forecast_label"] == "partially_beyond_sample"
    assert partial_body["actual_availability"] == {
        "status": "partial",
        "observed_targets": 9,
        "unobserved_targets": 11,
    }
    assert partial_body["points"][8]["actual"] is not None
    assert partial_body["points"][9]["actual"] is None

    beyond = _post(
        client,
        {
            "origin": "2024-05-16T23:59:00Z",
            "horizon": 2,
            "parameter_set": "operational",
        },
    )
    assert beyond.status_code == 200
    beyond_body = beyond.get_json()
    assert beyond_body["forecast_label"] == "beyond_observed_sample"
    assert beyond_body["actual_availability"]["status"] == "none"
    assert all(point["actual"] is None for point in beyond_body["points"])
    assert beyond_body["live_telemetry"] is False


def test_horizon_edges(client):
    one = _post(
        client,
        {
            "origin": "2024-05-15T23:59:00Z",
            "horizon": 1,
            "parameter_set": "operational",
        },
    )
    assert one.status_code == 200
    assert one.get_json()["horizon"] == 1
    assert one.get_json()["published_evaluation_horizon"] is True
    for horizon in (0, 1441):
        response = _post(
            client,
            {
                "origin": "2024-05-15T23:59:00Z",
                "horizon": horizon,
                "parameter_set": "operational",
            },
        )
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == "invalid_horizon"


def test_non_integer_horizons_are_rejected(client):
    origin = "2024-05-15T23:59:00Z"
    for horizon in (1.5, 15.0, True, False, "15"):
        response = _post(
            client,
            {"origin": origin, "horizon": horizon, "parameter_set": "operational"},
        )
        assert response.status_code == 400, horizon
        assert response.get_json()["error"]["code"] == "invalid_horizon"


def test_invalid_timestamps_and_parameter_sets(client):
    base = {"horizon": 15, "parameter_set": "operational"}
    cases = (
        {**base, "origin": "2024-05-15T23:59:00"},
        {**base, "origin": "2024-05-15T23:59:30Z"},
        {**base, "origin": "not-a-time"},
        {**base, "origin": "2024-05-17T00:00:00Z"},
    )
    for payload in cases:
        response = _post(client, payload)
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] in {"invalid_timestamp", "invalid_origin"}
    unsupported = _post(
        client,
        {
            "origin": "2024-05-15T23:59:00Z",
            "horizon": 15,
            "parameter_set": "client_coefficients",
        },
    )
    assert unsupported.status_code == 400
    assert unsupported.get_json()["error"]["code"] == "invalid_parameter_set"
    injected = _post(client, {**OPERATIONAL, "coefficients": [-0.1, 0.2]})
    assert injected.status_code == 400


def test_origins_before_estimation_and_validation_window(client):
    early_operational = _post(
        client,
        {
            "origin": "2024-05-15T23:58:00Z",
            "horizon": 1,
            "parameter_set": "operational",
        },
    )
    assert early_operational.status_code == 400
    assert early_operational.get_json()["error"]["code"] == "origin_before_fit"
    early_validation = _post(
        client,
        {
            "origin": "2024-05-14T23:58:00Z",
            "horizon": 1,
            "parameter_set": "validation",
        },
    )
    assert early_validation.status_code == 400
    assert early_validation.get_json()["error"]["code"] == "origin_before_fit"
    overflow = _post(
        client,
        {
            "origin": "2024-05-15T23:00:00Z",
            "horizon": 120,
            "parameter_set": "validation",
        },
    )
    assert overflow.status_code == 400
    assert overflow.get_json()["error"]["code"] == "validation_window"
    day5_as_validation = _post(
        client,
        {
            "origin": "2024-05-15T23:59:00Z",
            "horizon": 1,
            "parameter_set": "validation",
        },
    )
    assert day5_as_validation.status_code == 400
    assert day5_as_validation.get_json()["error"]["code"] == "validation_window"


def test_future_observations_do_not_change_the_forecast(services):
    dataset_path = services.dataset.path
    before = hashlib.sha256(dataset_path.read_bytes()).hexdigest()
    values = services.dataset.target.copy()
    origin = 6400
    original = services.forecast.forecast_from_values(values, origin, 30, "operational")
    leaked = values.copy()
    leaked[origin + 1 :] += 1_000_000.0
    unchanged = services.forecast.forecast_from_values(leaked, origin, 30, "operational")
    np.testing.assert_allclose(unchanged, original, rtol=FORECAST_RTOL, atol=FORECAST_ATOL)
    moved_origin = values.copy()
    moved_origin[origin] += 1_000_000.0
    shifted = services.forecast.forecast_from_values(moved_origin, origin, 30, "operational")
    assert not np.allclose(shifted, original, rtol=FORECAST_RTOL, atol=FORECAST_ATOL)
    after = hashlib.sha256(dataset_path.read_bytes()).hexdigest()
    assert before == after


def test_forecast_state_exposes_both_parameter_sets(client):
    response = client.get("/api/forecast/state")
    assert response.status_code == 200
    body = response.get_json()
    assert body["model"] == SELECTED_MODEL
    assert body["scale"] == "raw"
    assert body["prediction_intervals_available"] is False
    assert body["supported_horizons"] == {"minimum": 1, "maximum": 1440}
    assert body["published_evaluation_horizons"] == [1, 15, 30, 60, 1440]
    operational = body["parameter_sets"]["operational"]
    validation = body["parameter_sets"]["validation"]
    assert operational["fit_through"] == "2024-05-15T23:59:00Z"
    assert operational["legal_origins"]["end"] == "2024-05-16T23:59:00Z"
    assert validation["fit_through"] == "2024-05-14T23:59:00Z"
    assert validation["target_window"]["end"] == "2024-05-15T23:59:00Z"
    text = response.get_data(as_text=True)
    assert "C:\\" not in text
    assert "ibrah" not in text
    assert "estimated_error_variance" not in text


def test_replay_catalog_lists_only_saved_rolling_records(client):
    response = client.get("/api/forecast/replay/catalog")
    assert response.status_code == 200
    body = response.get_json()
    assert body["design"] == "rolling_origin_endpoint"
    assert body["live_telemetry"] is False
    assert body["fixed_origin_included"] is False
    options = body["options"]
    assert options
    assert all(item["horizon"] in {1, 15, 30, 60} for item in options)
    assert all(item["split"] in {"validation", "test"} for item in options)
    models = {item["model"] for item in options}
    assert "Holt-Winters" not in " ".join(models)
    assert not any(model.startswith("OLS") for model in models)
    test_sarima = [
        item
        for item in options
        if item["split"] == "test"
        and item["horizon"] == 15
        and item["model"] == SELECTED_MODEL
        and item["scale"] == "raw"
    ]
    assert len(test_sarima) == 1
    assert test_sarima[0]["n"] == 1426
    assert test_sarima[0]["selected"] is True
    assert test_sarima[0]["protocol"] == "strict_test_rolling"
    test_60 = next(
        item
        for item in options
        if item["split"] == "test" and item["horizon"] == 60 and item["model"] == SELECTED_MODEL
    )
    assert test_60["n"] == 1381
    validation_scales = {
        item["scale"]
        for item in options
        if item["split"] == "validation" and item["horizon"] == 15 and item["model"] == SELECTED_MODEL
    }
    assert validation_scales == {"raw", "log"}
    log_row = next(
        item
        for item in options
        if item["split"] == "validation" and item["scale"] == "log" and item["model"] == SELECTED_MODEL
    )
    assert log_row["selected"] is False
    assert log_row["protocol"] == "strict_validation"
    assert sum(1 for item in options if item["split"] == "test") == 28
    sample = client.get(
        "/api/forecast/replay",
        query_string={
            "split": log_row["split"],
            "horizon": str(log_row["horizon"]),
            "model": log_row["model"],
            "scale": log_row["scale"],
        },
    )
    assert sample.status_code == 200
    assert sample.get_json()["n"] == log_row["n"]
    assert sample.get_json()["single_origin_path"] is False
