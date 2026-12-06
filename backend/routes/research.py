"""Published research results for the analysis and diagnostics pages.

Each route reads a fixed set of allowlisted artifacts. Query parameters only
choose among named options and never select files.
"""

from flask import Blueprint, request

from backend.routes import json_response, services

bp = Blueprint("research", __name__)

# Artifacts are immutable for the life of the process.
CACHE_SECONDS = 3600


def _cached_response(payload: object):
    response, status = json_response(payload)
    response.headers["Cache-Control"] = f"public, max-age={CACHE_SECONDS}"
    return response, status


def _option(name: str, default: str | None = None) -> str:
    return request.args.get(name, default or "").strip()


@bp.get("/stationarity")
def stationarity():
    return _cached_response(services().research.stationarity())


@bp.get("/stationarity/series")
def stationarity_series():
    return _cached_response(services().research.stationarity_series(_option("transformation", "raw")))


@bp.get("/decomposition")
def decomposition():
    return _cached_response(services().research.decomposition(_option("method", "additive")))


@bp.get("/features")
def features():
    return _cached_response(services().research.features())


@bp.get("/identification")
def identification():
    return _cached_response(services().research.identification())


@bp.get("/identification/correlations")
def correlations():
    return _cached_response(services().research.correlations(_option("series", "log_diff")))


@bp.get("/selection")
def selection():
    return _cached_response(services().research.selection())


@bp.get("/fixed-origin")
def fixed_origin():
    return _cached_response(services().research.fixed_origin())


@bp.get("/parameters")
def parameters():
    return _cached_response(services().research.parameters())


@bp.get("/residuals")
def residuals():
    return _cached_response(services().research.residuals())


@bp.get("/residuals/series")
def residual_series():
    return _cached_response(
        services().research.residual_series(_option("scale", "raw"), _option("model"))
    )


@bp.get("/estimation")
def estimation():
    return _cached_response(services().research.estimation())


@bp.get("/box-jenkins")
def box_jenkins():
    return _cached_response(services().research.box_jenkins())


@bp.get("/box-jenkins/innovations")
def box_jenkins_innovations():
    return _cached_response(services().research.bj_innovations(_option("scale", "raw")))
