"""Production serving and release assembly regressions."""

import json
import shutil

import pytest

from backend.app import create_app
from backend.config import Config
from backend.deployment import DATASET, MANIFEST, METADATA, NOTICE, RUNTIME_SCRIPTS, manifest_problems, runtime_paths, sync_rules
from backend.routes.frontend import RESEARCH_REPORT_PATH
from backend.services.artifacts import SPECS

ENTRY = '<!doctype html><main>CloudCast</main><script src="/assets/main-B7ad1632.js"></script>'
# Static response probe for the temporary test tree only.
REPORT_PROBE = b"%PDF-1.7\nStatic byte-serving test\n"


@pytest.fixture(scope="module")
def release(tmp_path_factory):
    root = tmp_path_factory.mktemp("cloudcast-release")
    for name in (MANIFEST, *runtime_paths()):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(Config.REPO_ROOT / name, target)
    dist = root / "frontend/dist"
    (dist / "assets").mkdir(parents=True)
    (dist / ".vite").mkdir()
    (dist / "documents").mkdir()
    (dist / RESEARCH_REPORT_PATH).write_bytes(REPORT_PROBE)
    (dist / "documents/unlisted.txt").write_text("private test content", encoding="utf-8")
    (dist / "index.html").write_text(ENTRY, encoding="utf-8")
    (dist / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    (dist / "assets/main-B7ad1632.js").write_text("export {};", encoding="utf-8")
    (dist / "assets/research-x6f0T38m.js").write_text("export {};", encoding="utf-8")
    (dist / ".vite/manifest.json").write_text(json.dumps({
        "index.html": {"file": "assets/main-B7ad1632.js", "isEntry": True},
        "research.tsx": {"file": "assets/research-x6f0T38m.js", "isDynamicEntry": True},
    }), encoding="utf-8")

    class ProductionConfig(Config):
        ENV = "production"
        REPO_ROOT = root
        DATASET_PATH = root / DATASET
        METADATA_PATH = root / METADATA
        FRONTEND_DIST = dist

    return ProductionConfig


@pytest.fixture(scope="module")
def production(release):
    return create_app(release).test_client()


@pytest.mark.parametrize("route", ["/", "/forecast", "/data", "/analysis", "/models", "/diagnostics", "/methodology", "/forecast/"])
def test_direct_frontend_navigation(production, route):
    response = production.get(route)
    assert response.status_code == 200
    assert response.mimetype == "text/html"
    assert response.get_data(as_text=True) == ENTRY
    assert response.cache_control.no_cache
    assert production.get(route, headers={"If-None-Match": response.headers["ETag"]}).status_code == 304


def test_static_content_types_and_cache(production):
    response = production.get("/assets/main-B7ad1632.js")
    assert response.status_code == 200
    assert response.mimetype in ("text/javascript", "application/javascript")
    assert response.cache_control.max_age == 31_536_000
    assert response.cache_control.immutable
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert production.get("/favicon.svg").mimetype == "image/svg+xml"


def test_public_report_uses_inline_pdf_with_original_bytes(production):
    path = f"/{RESEARCH_REPORT_PATH}"
    response = production.get(path)
    assert response.status_code == 200
    assert response.mimetype == "application/pdf"
    assert response.headers["Content-Disposition"] == "inline; filename=CloudCast-Final-Report.pdf"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.cache_control.no_cache
    assert response.data == REPORT_PROBE

    partial = production.get(path, headers={"Range": "bytes=0-4"})
    assert partial.status_code == 206
    assert partial.data == REPORT_PROBE[:5]


@pytest.mark.parametrize("route", [
    "/api/unknown", "/api/research/unknown", "/assets/missing-Q7ad1632.js", "/unknown",
    "/assets/%2e%2e/index.html", "/assets/%2e%2e%5cindex.html", "/assets/%252e%252e/index.html",
    "/.vite/manifest.json", "/scripts/13_forecast_function.py", "/data/processed/azure_llm_one_minute.csv",
    "/report/report.docx", "/static/credentials.json",
    "/documents/missing.pdf", "/documents/unlisted.txt", "/documents/%2e%2e/index.html",
])
def test_private_or_missing_routes_keep_their_404(production, route):
    response = production.get(route)
    assert response.status_code == 404
    assert response.get_json()["error"]["code"] == "not_found"
    assert ENTRY not in response.get_data(as_text=True)


def test_complete_runtime_manifest_matches_registry_and_generated_rules():
    names = runtime_paths()
    assert len(names) == len(set(names))
    registered = {spec.relative_path for spec in SPECS}
    assert DATASET in registered
    assert set(names) == registered | {METADATA, NOTICE, *RUNTIME_SCRIPTS}
    assert manifest_problems(Config.REPO_ROOT) == []
    sync_rules(Config.REPO_ROOT, check=True)


def test_release_readiness(production):
    response = production.get("/api/readiness")
    assert response.status_code == 200
    assert response.get_json() == {"ready": True, "problems": []}
    assert response.cache_control.no_store


@pytest.mark.parametrize("missing,expected", [
    ("outputs/stationarity/stationarity_tests.csv", "runtime"),
    ("frontend/dist/assets/research-x6f0T38m.js", "frontend"),
    (f"frontend/dist/{RESEARCH_REPORT_PATH}", "research report"),
])
def test_production_readiness_detects_missing_page_inputs(release, missing, expected):
    path = release.REPO_ROOT / missing
    saved = path.read_bytes()
    path.unlink()
    try:
        client = create_app(release).test_client()
        assert client.get("/api/health").status_code == 200
        response = client.get("/api/readiness")
        assert response.status_code == 503
        assert not response.get_json()["ready"]
        assert expected in response.get_json()["problems"][0].lower()
        assert missing not in response.get_data(as_text=True)
        if missing.endswith(RESEARCH_REPORT_PATH):
            response = client.get(f"/{RESEARCH_REPORT_PATH}")
            assert response.status_code == 404
            assert response.mimetype == "application/json"
    finally:
        path.write_bytes(saved)


def test_metadata_uses_portable_identifiers_and_api_filters_paths(production):
    metadata = json.loads(Config.METADATA_PATH.read_text(encoding="utf-8"))
    assert metadata["output_file"] == DATASET
    assert metadata["code_trace"]["file"] == "data/raw/AzureLLMInferenceTrace_code_1week.csv"
    assert metadata["conversation_trace"]["file"] == "data/raw/AzureLLMInferenceTrace_conv_1week.csv"
    assert production.get("/api/dataset").get_json()["quality"]["metadata_sha256_matches"]
    for url in ("/api/dataset", "/api/readiness", "/api/unknown"):
        body = production.get(url).get_data(as_text=True)
        assert "output_file" not in body
        assert "data/raw/" not in body
        assert "Traceback" not in body


def test_unexpected_api_error_omits_internal_details(production, monkeypatch):
    dataset = production.application.extensions["cloudcast"].dataset

    def unavailable():
        raise OSError("Unexpected read failure at /private/internal/metadata.json")

    monkeypatch.setattr(dataset, "summary", unavailable)
    response = production.get("/api/dataset")
    assert response.status_code == 500
    assert response.get_json() == {"error": {"code": "internal_error", "message": "Internal server error"}}
