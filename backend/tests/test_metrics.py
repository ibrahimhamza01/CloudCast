"""Published metrics stay inside their evaluation protocols."""

import math

from backend.services.forecast import SELECTED_MODEL

SARIMA_TEST_RMSE = {
    ("rolling", 1): 25134.09,
    ("rolling", 15): 33316.06,
    ("rolling", 30): 39656.35,
    ("rolling", 60): 52059.44,
    ("fixed", 1440): 81294.15,
}


def _sarima_row(body):
    matches = [
        row
        for row in body["rows"]
        if row["model"] == SELECTED_MODEL and row["scale"] == "raw" and row["selected"] is True
    ]
    assert len(matches) >= 1
    return matches[0]


def test_known_sarima_test_rmse_values_come_from_artifacts(client, services):
    frame = services.artifacts.get_csv("test_metrics")
    for (mode, horizon), rounded in SARIMA_TEST_RMSE.items():
        official = frame[
            (frame["mode"] == mode)
            & (frame["horizon"] == horizon)
            & (frame["model"] == SELECTED_MODEL)
        ]
        assert len(official) == 1
        expected = float(official.iloc[0]["RMSE"])
        assert round(expected, 2) == rounded
        protocol = "fixed_origin_test" if mode == "fixed" else "strict_test_rolling"
        response = client.get(
            "/api/comparison",
            query_string={"protocol": protocol, "horizon": str(horizon)},
        )
        assert response.status_code == 200
        body = response.get_json()
        assert body["ranked"] is False
        row = _sarima_row(body)
        assert row["metrics"]["RMSE"] == expected
        assert row["split"] == "test"
        assert row["protocol"] == protocol
        assert row["horizon"] == horizon
        assert row["source"] == "h_step_predictions/test_metrics.csv"
        text = response.get_data(as_text=True)
        assert "NaN" not in text
        assert "Infinity" not in text


def test_protocols_are_not_merged(client, services):
    strict = client.get(
        "/api/comparison",
        query_string={"protocol": "strict_validation", "horizon": "15"},
    )
    assert strict.status_code == 200
    strict_body = strict.get_json()
    assert strict_body["protocol"] == "strict_validation"
    assert {row["protocol"] for row in strict_body["rows"]} == {"strict_validation"}
    assert {row["split"] for row in strict_body["rows"]} == {"validation"}
    sources = {row["source"] for row in strict_body["rows"]}
    assert "forecast_function/validation_metrics.csv" in sources
    assert "h_step_predictions/test_metrics.csv" not in sources
    selected = _sarima_row(strict_body)
    metrics = services.artifacts.get_csv("validation_metrics")
    official = metrics[
        (metrics["scale"] == "raw")
        & (metrics["model"] == SELECTED_MODEL)
        & (metrics["horizon"] == 15)
    ]
    assert len(official) == 1
    assert selected["metrics"]["RMSE"] == float(official.iloc[0]["RMSE"])
    summary = client.get("/api/overview").get_json()["selection"]
    saved = services.artifacts.get_json("forecast_summary")
    assert summary["primary_validation_rmse"] == float(saved["validation_RMSE"])
    assert selected["source"] == "forecast_function/validation_metrics.csv"
    assert summary["source"] == "forecast_function/summary.json"

    aligned = client.get(
        "/api/comparison",
        query_string={"protocol": "target_aligned_validation", "horizon": "15"},
    )
    assert aligned.status_code == 200
    aligned_body = aligned.get_json()
    assert aligned_body["protocol"] == "target_aligned_validation"
    assert {row["protocol"] for row in aligned_body["rows"]} == {"target_aligned_validation"}
    assert "forecast_function/validation_metrics.csv" not in {
        row["source"] for row in aligned_body["rows"]
    }


def test_unpublished_horizons_are_rejected(client):
    strict = client.get(
        "/api/comparison",
        query_string={"protocol": "strict_validation", "horizon": "1440"},
    )
    assert strict.status_code == 400
    fixed = client.get(
        "/api/comparison",
        query_string={"protocol": "fixed_origin_test", "horizon": "15"},
    )
    assert fixed.status_code == 400
    unknown = client.get(
        "/api/comparison",
        query_string={"protocol": "test_ranking", "horizon": "15"},
    )
    assert unknown.status_code == 400


def test_missing_metric_cells_are_null(client):
    response = client.get(
        "/api/comparison",
        query_string={"protocol": "target_aligned_validation", "horizon": "15"},
    )
    assert response.status_code == 200
    for row in response.get_json()["rows"]:
        metrics = row["metrics"]
        assert set(metrics) == {
            "MAE",
            "MSE",
            "RMSE",
            "sMAPE",
            "Bias",
            "error_variance",
            "negative_predictions",
        }
        assert all(value is None or math.isfinite(value) for value in metrics.values())
    feature_rows = [
        row
        for row in response.get_json()["rows"]
        if row["source"] == "feature_selection/validation_metrics.csv"
    ]
    assert feature_rows
    assert all(row["metrics"]["MSE"] is None for row in feature_rows)


def test_overview_preserves_negative_results_and_rejected_whiteness(client, services):
    response = client.get("/api/overview")
    assert response.status_code == 200
    body = response.get_json()
    assert body["observation_count"] == 7200
    assert body["selection"]["criterion"]
    assert body["selection"]["model"] == SELECTED_MODEL
    assert body["selection"]["scale"] == "raw"
    assert body["test_performance"]["primary_horizon"] == 15
    comparisons = body["test_performance"]["reference_comparisons"]
    negative = [
        item
        for item in comparisons
        if (item["horizon"] == 60 and item["mode"] == "rolling")
        or (item["horizon"] == 1440 and item["mode"] == "fixed")
    ]
    assert len(negative) == 2
    assert all(item["improvement_percent"] < 0 for item in negative)
    improvements = services.artifacts.get_csv("baseline_improvements")
    for item in negative:
        official = improvements[
            (improvements["mode"] == item["mode"])
            & (improvements["horizon"] == item["horizon"])
            & improvements["validation_selected_reference"].map(
                lambda value: value is True or str(value).lower() == "true"
            )
        ]
        assert len(official) == 1
        assert item["improvement_percent"] == float(official.iloc[0]["improvement_percent"])
    assert body["whiteness"]["whiteness_rejected"] is True
    text = " ".join(body["limitations"])
    assert "not a winner at every horizon" in text
    assert "whiteness" in text.lower()
    assert "not used to reselect" in text
    assert body["live_telemetry"] is False
    text_body = response.get_data(as_text=True)
    assert "C:\\" not in text_body
    assert "ibrah" not in text_body
    assert "NaN" not in text_body
