"""Dataset description and series retrieval."""

from flask import Blueprint, request

from backend.errors import ApiError
from backend.services.dataset import WORKLOAD_COLUMNS, parse_query_int, parse_timestamp
from backend.routes import json_response, services

bp = Blueprint("dataset", __name__)


@bp.get("/dataset")
def dataset():
    """Quality, partitions, and descriptive statistics of the processed series."""
    return json_response(services().dataset.summary())


@bp.get("/dataset/statistics")
def dataset_statistics():
    """Descriptive statistics and Pearson correlations for a UTC window."""
    start_text = request.args.get("start")
    end_text = request.args.get("end")
    start = parse_timestamp(start_text, "start") if start_text else None
    end = parse_timestamp(end_text, "end") if end_text else None
    return json_response(services().dataset.statistics(start, end))


@bp.get("/series")
def series():
    """Full-resolution workload rows, with optional visualization downsampling."""
    start_text = request.args.get("start")
    end_text = request.args.get("end")
    start = parse_timestamp(start_text, "start") if start_text else None
    end = parse_timestamp(end_text, "end") if end_text else None
    requested = []
    for item in request.args.getlist("columns"):
        requested.extend(part.strip() for part in item.split(",") if part.strip())
    columns = requested or list(WORKLOAD_COLUMNS)
    max_points = None
    if "max_points" in request.args:
        max_points = parse_query_int(request.args.get("max_points"), "max_points", 1, 100_000)
    if request.args.get("columns") == "":
        raise ApiError("Select at least one workload column.", code="unknown_column")
    return json_response(services().dataset.series(start, end, columns, max_points))
