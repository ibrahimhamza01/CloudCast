"""Liveness stays up when readiness does not."""


def test_health_is_alive(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.get_json() == {"status": "ok"}


def test_readiness_when_artifacts_load(client):
    response = client.get("/api/readiness")
    assert response.status_code == 200
    body = response.get_json()
    assert body["ready"] is True
    assert body["problems"] == []


def test_readiness_reports_failure_without_paths(client, services):
    original = services.forecast.ready
    services.forecast.ready = False
    services.forecast.problems = ["Forecast artifacts could not be validated."]
    try:
        response = client.get("/api/readiness")
        assert response.status_code == 503
        body = response.get_json()
        assert body["ready"] is False
        assert body["problems"] == ["Forecast artifacts could not be validated."]
        text = response.get_data(as_text=True)
        assert "C:\\" not in text
        assert "Traceback" not in text
    finally:
        services.forecast.ready = original
        services.forecast.problems = []


def test_health_does_not_depend_on_readiness(client, services):
    original = services.dataset.ready
    services.dataset.ready = False
    try:
        response = client.get("/api/health")
        assert response.status_code == 200
    finally:
        services.dataset.ready = original


def test_unknown_api_route_is_json(client):
    response = client.get("/api/does-not-exist")
    assert response.status_code == 404
    body = response.get_json()
    assert body["error"]["code"] == "not_found"
    assert "<html" not in response.get_data(as_text=True).lower()
