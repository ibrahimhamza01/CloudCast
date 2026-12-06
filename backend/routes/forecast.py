"""Forecast state, one-origin paths, the published path, and rolling replay."""

from flask import Blueprint, request

from backend.errors import ApiError
from backend.services.dataset import parse_query_int
from backend.routes import json_response, services

bp = Blueprint("forecast", __name__)

_FORECAST_FIELDS = {"origin", "horizon", "parameter_set"}


@bp.get("/forecast/state")
def forecast_state():
    """Selected specification and the two frozen parameter sets."""
    return json_response(services().forecast.state_payload())


@bp.post("/forecast")
def forecast():
    """One-origin path from the research forecast function."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ApiError("Request body must be a JSON object.", code="bad_request")
    unknown = sorted(set(payload) - _FORECAST_FIELDS)
    if unknown:
        raise ApiError(
            "Unsupported forecast fields.",
            code="bad_request",
            details={"fields": unknown},
        )
    missing = sorted(_FORECAST_FIELDS - set(payload))
    if missing:
        raise ApiError(
            "Forecast request is missing required fields.",
            code="bad_request",
            details={"fields": missing},
        )
    result = services().forecast.forecast(
        payload["origin"], payload["horizon"], payload["parameter_set"]
    )
    return json_response(result)


@bp.get("/forecast/published")
def published():
    """Saved 1,440-step forecast, with Day 5 actuals joined for comparison."""
    return json_response(services().forecast.published())


@bp.get("/forecast/replay/catalog")
def replay_catalog():
    """Rolling-origin models and horizons present in the saved forecast tables."""
    return json_response(services().forecast.replay_catalog())


@bp.get("/forecast/replay")
def replay():
    """Official rolling-origin endpoints. This is not a single multi-step path."""
    split = request.args.get("split", "")
    horizon = parse_query_int(request.args.get("horizon"), "horizon", 1, 1440)
    model = request.args.get("model", "").strip()
    if not model:
        raise ApiError("model is required.", code="bad_request")
    scale = request.args.get("scale")
    if scale is not None:
        scale = scale.strip()
    return json_response(services().forecast.replay(split, horizon, model, scale or None))
