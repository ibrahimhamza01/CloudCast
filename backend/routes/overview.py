"""Landing-page summary assembled from research artifacts."""

from flask import Blueprint

from backend.routes import json_response, services

bp = Blueprint("overview", __name__)


@bp.get("/overview")
def overview():
    """Dataset facts plus the published selection and test results."""
    return json_response(services().metrics.overview())
