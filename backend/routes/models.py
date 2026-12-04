"""Protocol-specific model comparison."""

from flask import Blueprint, request

from backend.routes import json_response, services
from backend.services.dataset import parse_query_int

bp = Blueprint("models", __name__)


@bp.get("/comparison")
def comparison():
    """Metrics from one evaluation protocol. Rows are not a cross-protocol ranking."""
    protocol = request.args.get("protocol", "").strip()
    horizon = parse_query_int(request.args.get("horizon"), "horizon", 1, 1440)
    return json_response(services().metrics.comparison(protocol, horizon))
