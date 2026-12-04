"""Shared Flask client. The research forecast modules load once per session."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pytest

from backend.app import create_app


@pytest.fixture(scope="session")
def app():
    application = create_app()
    loaded = application.extensions["cloudcast"]
    assert loaded.dataset.ready, loaded.dataset.problems
    assert loaded.forecast.ready, loaded.forecast.problems
    return application


@pytest.fixture(scope="session")
def client(app):
    return app.test_client()


@pytest.fixture(scope="session")
def services(app):
    return app.extensions["cloudcast"]
