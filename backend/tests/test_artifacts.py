"""Artifact loading, JSON safety, and unavailable optional files."""

import math

import pytest

from backend.errors import ArtifactUnavailable
from backend.serialize import json_ready


def test_nonfinite_values_become_null():
    assert json_ready(float("nan")) is None
    assert json_ready(float("inf")) is None
    assert json_ready(float("-inf")) is None
    assert math.isnan(float("nan"))
    payload = json_ready({"value": float("nan"), "items": [1.0, float("inf")]})
    assert payload == {"value": None, "items": [1.0, None]}


def test_required_inventory_is_present(services):
    rows = services.artifacts.inventory()
    required = [row for row in rows if row["required"]]
    assert required
    assert all(row["present"] and row["bytes"] > 0 for row in required)
    assert all("\\" not in row["path"] and ":" not in row["path"] for row in rows)
    assert services.artifacts.get_csv("validation_metrics")["RMSE"].notna().all()


def test_unknown_artifact_key_is_rejected(services):
    with pytest.raises(ArtifactUnavailable) as caught:
        services.artifacts.get_csv("not_a_real_artifact")
    assert caught.value.status == 503
    assert caught.value.code == "artifact_unavailable"
    assert "C:\\" not in caught.value.message


def test_missing_optional_replay_is_explicit(client, services, monkeypatch):
    def missing(key):
        raise ArtifactUnavailable("validation_forecasts")

    monkeypatch.setattr(services.artifacts, "get_csv", missing)
    response = client.get(
        "/api/forecast/replay",
        query_string={
            "split": "validation",
            "horizon": "15",
            "model": "SARIMA(0,1,1)(1,0,0)[1440]",
            "scale": "raw",
        },
    )
    assert response.status_code == 503
    body = response.get_json()
    assert body["error"]["code"] == "artifact_unavailable"
    text = response.get_data(as_text=True)
    assert "C:\\" not in text
    assert "Traceback" not in text
    assert "<html" not in text.lower()
