"""Shared route helpers."""

from flask import current_app, jsonify

from backend.serialize import json_ready


def services():
    """Return the services attached to the current application."""
    return current_app.extensions["cloudcast"]


def json_response(payload: object, status: int = 200):
    """Serialize a payload, converting non-finite numbers to null."""
    return jsonify(json_ready(payload)), status
