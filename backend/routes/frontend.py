"""Serve the Vite build and the public React routes from the same origin."""

from pathlib import Path
import re

from flask import Flask, abort, send_from_directory

REACT_ROUTES = ("/", "/forecast", "/data", "/analysis", "/models", "/diagnostics", "/methodology")
RESEARCH_REPORT_PATH = "documents/CloudCast-Final-Report.pdf"
HASHED_ASSET = re.compile(r"-[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9]+$")
ONE_YEAR = 365 * 24 * 60 * 60


def register_frontend(app: Flask, dist: Path) -> None:
    dist = dist.resolve()
    assets = dist / "assets"

    def send_file(directory: Path, name: str, max_age: int):
        parts = name.split("/")
        if any(not part or part.startswith(".") or "\\" in part or ":" in part for part in parts):
            abort(404)
        path = directory / name
        try:
            if path.resolve() != path:
                abort(404)
        except (OSError, RuntimeError, ValueError):
            abort(404)
        return send_from_directory(directory, name, max_age=max_age)

    def entry():
        response = send_file(dist, "index.html", 0)
        response.headers["Cache-Control"] = "no-cache"
        return response

    for route in REACT_ROUTES:
        app.add_url_rule(route, "frontend_entry", entry, strict_slashes=False)

    @app.get("/favicon.svg")
    def favicon():
        return send_file(dist, "favicon.svg", 0)

    @app.get(f"/{RESEARCH_REPORT_PATH}")
    def research_report():
        response = send_file(dist, RESEARCH_REPORT_PATH, 0)
        response.mimetype = "application/pdf"
        response.cache_control.no_cache = True
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/assets/<path:name>")
    def asset(name: str):
        hashed = bool(HASHED_ASSET.search(Path(name).name))
        response = send_file(assets, name, ONE_YEAR if hashed else 0)
        response.cache_control.immutable = hashed
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response
