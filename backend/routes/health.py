"""Liveness and readiness."""

from flask import Blueprint

from backend.routes import json_response, services

bp = Blueprint("health", __name__)


@bp.get("/health")
def health():
    """Process liveness. This does not check research artifacts."""
    return json_response({"status": "ok"})


@bp.get("/readiness")
def readiness():
    """Essential dataset and forecast inputs are loaded."""
    loaded = services()
    ready = loaded.dataset.ready and loaded.forecast.ready
    problems = [*loaded.dataset.problems, *loaded.forecast.problems]
    body = {"ready": ready, "problems": problems}
    return json_response(body, 200 if ready else 503)
