"""Flask application factory."""

from __future__ import annotations

import os

from flask import Flask, jsonify, request
from flask.json.provider import DefaultJSONProvider
from werkzeug.exceptions import HTTPException

from backend.config import Config
from backend.errors import ApiError
from backend.routes.dataset import bp as dataset_bp
from backend.routes.forecast import bp as forecast_bp
from backend.routes.frontend import register_frontend
from backend.routes.health import bp as health_bp
from backend.routes.models import bp as models_bp
from backend.routes.overview import bp as overview_bp
from backend.routes.research import bp as research_bp
from backend.serialize import json_ready
from backend.services.artifacts import ArtifactStore
from backend.services.dataset import DatasetService
from backend.services.forecast import ForecastService
from backend.services.metrics import MetricsService
from backend.services.research import ResearchService


class StrictJSONProvider(DefaultJSONProvider):
    """Reject non-finite floats instead of emitting invalid JSON."""

    def dumps(self, obj, **kwargs):
        kwargs["allow_nan"] = False
        return super().dumps(obj, **kwargs)

    def default(self, o):
        try:
            return json_ready(o)
        except TypeError:
            return super().default(o)


class Services:
    """Process-local services. No global mutable research state is exposed."""

    def __init__(
        self,
        dataset: DatasetService,
        artifacts: ArtifactStore,
        forecast: ForecastService,
        metrics: MetricsService,
        research: ResearchService,
        deployment_problems: list[str],
    ) -> None:
        self.dataset = dataset
        self.artifacts = artifacts
        self.forecast = forecast
        self.metrics = metrics
        self.research = research
        self.deployment_problems = deployment_problems


def create_app(config: type[Config] | None = None) -> Flask:
    """Build the API. Essential inputs are validated during construction."""
    os.environ["MPLBACKEND"] = "Agg"
    settings = config or Config
    app = Flask(__name__, static_folder=None)
    app.config.from_object(settings)
    app.json = StrictJSONProvider(app)
    app.config["MAX_CONTENT_LENGTH"] = 65_536
    deployment_problems = []
    if settings.ENV == "production":
        from backend.deployment import frontend_problems, manifest_problems

        app.config.update(DEBUG=False, TESTING=False)
        deployment_problems = manifest_problems(settings.REPO_ROOT) + frontend_problems(settings.FRONTEND_DIST)
        if deployment_problems:
            app.logger.error("Deployment validation failed: %s", " ".join(deployment_problems))

    artifacts = ArtifactStore(settings.REPO_ROOT)
    dataset = DatasetService(settings.DATASET_PATH, settings.METADATA_PATH)
    dataset.load()
    forecast = ForecastService(settings, artifacts, dataset)
    forecast.load()
    metrics = MetricsService(artifacts, dataset)
    research = ResearchService(artifacts, dataset)
    app.extensions["cloudcast"] = Services(dataset, artifacts, forecast, metrics, research, deployment_problems)

    app.register_blueprint(health_bp, url_prefix="/api")
    app.register_blueprint(dataset_bp, url_prefix="/api")
    app.register_blueprint(overview_bp, url_prefix="/api")
    app.register_blueprint(forecast_bp, url_prefix="/api")
    app.register_blueprint(models_bp, url_prefix="/api")
    app.register_blueprint(research_bp, url_prefix="/api/research")
    register_frontend(app, settings.FRONTEND_DIST)
    _register_errors(app)
    return app


def _register_errors(app: Flask) -> None:
    @app.errorhandler(ApiError)
    def handle_api(error: ApiError):
        return jsonify(
            json_ready(
                {
                    "error": {
                        "code": error.code,
                        "message": error.message,
                        "details": error.details,
                    }
                }
            )
        ), error.status

    @app.errorhandler(HTTPException)
    def handle_http(error: HTTPException):
        if request.path.startswith("/api"):
            message = "API endpoint not found" if error.code == 404 else error.name
        else:
            message = "Not found" if error.code == 404 else error.name
        return jsonify({"error": {"code": "not_found" if error.code == 404 else "http_error", "message": message}}), error.code

    @app.errorhandler(Exception)
    def handle_unexpected(error: Exception):
        if isinstance(error, HTTPException):
            return handle_http(error)
        app.logger.exception("Unhandled API error")
        return jsonify({"error": {"code": "internal_error", "message": "Internal server error"}}), 500


if __name__ == "__main__":
    application = create_app()
    application.run(host=Config.HOST, port=Config.PORT)
