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
    """The dataset, forecasting engine, and deployed application are ready."""
    loaded = services()
    ready = loaded.dataset.ready and loaded.forecast.ready and not loaded.deployment_problems
    problems = [*loaded.dataset.problems, *loaded.forecast.problems, *loaded.deployment_problems]
    body = {"ready": ready, "problems": problems}
    response, status = json_response(body, 200 if ready else 503)
    response.headers["Cache-Control"] = "no-store"
    return response, status
