"""Research pages read published artifacts without re-estimating or reselecting anything."""

import json
import math

import numpy as np
import pytest

from backend.errors import ArtifactUnavailable
from backend.services.forecast import EXPECTED_OPERATIONAL, EXPECTED_VALIDATION, SELECTED_MODEL
from backend.services.research import RETAINED_MODELS

ENDPOINTS = (
    "/api/research/stationarity",
    "/api/research/stationarity/series?transformation=log_diff",
    "/api/research/decomposition?method=additive",
    "/api/research/decomposition?method=log",
    "/api/research/features",
    "/api/research/identification",
    "/api/research/identification/correlations?series=log_diff",
    "/api/research/selection",
    "/api/research/fixed-origin",
    "/api/research/parameters",
    "/api/research/residuals",
    "/api/research/residuals/series?scale=raw&model=SARIMA(0,1,1)(1,0,0)[1440]",
    "/api/research/estimation",
    "/api/research/box-jenkins",
    "/api/research/box-jenkins/innovations?scale=raw",
)


def _get(client, url, **query):
    response = client.get(url, query_string=query or None)
    assert response.status_code == 200, response.get_data(as_text=True)[:400]
    return response.get_json()


def _rmse(actual, prediction):
    error = np.asarray(actual, dtype=float) - np.asarray(prediction, dtype=float)
    return float(np.sqrt(np.mean(error**2)))


@pytest.mark.parametrize("url", ENDPOINTS)
def test_research_endpoints_return_strict_json_without_local_paths(client, url):
    response = client.get(url)
    assert response.status_code == 200
    text = response.get_data(as_text=True)
    json.loads(text, parse_constant=lambda token: pytest.fail(f"non-finite token {token}"))
    assert "C:\\" not in text
    assert "ibrah" not in text
    assert "outputs/" not in text
    assert response.headers["Cache-Control"].startswith("public")


@pytest.mark.parametrize(
    "url",
    (
        "/api/research/stationarity/series?transformation=../../data/raw",
        "/api/research/decomposition?method=multiplicative.csv",
        "/api/research/identification/correlations?series=gpac_diff",
        "/api/research/residuals/series?scale=raw&model=OLS%20full",
        "/api/research/residuals/series?scale=log&model=BJ(0,0,0,5,1)",
        "/api/research/box-jenkins/innovations?scale=..",
    ),
)
def test_research_options_are_allowlisted(client, url):
    response = client.get(url)
    assert response.status_code == 400
    body = response.get_json()
    assert body["error"]["code"] == "bad_request"
    assert "C:\\" not in response.get_data(as_text=True)


def test_stationarity_keeps_both_samples_and_kpss_bounds(client, services):
    body = _get(client, "/api/research/stationarity")
    assert body["samples"]["assessment"]["rows"] == 5760
    assert body["samples"]["identification"]["rows"] == 4320
    saved = services.artifacts.get_csv("stationarity_tests")
    assert set(saved["evaluation_window"]) == {"train"}
    raw = next(row for row in body["assessment"] if row["key"] == "raw")
    official = saved[saved["transformation"] == "Raw"].iloc[0]
    assert raw["adf_p_value"] == float(official["adf_p_value"])
    assert raw["observations"] == 5760
    assert raw["kpss_p_value"] == 0.01 and raw["kpss_p_relation"] == "at_most"
    log_diff = next(row for row in body["assessment"] if row["key"] == "log_diff")
    assert log_diff["adf_rejects_unit_root"] is True
    assert log_diff["kpss_p_relation"] == "at_least"
    assert log_diff["kpss_rejects_stationarity"] is False
    assert {row["observations"] for row in body["identification"] if row["key"] == "raw"} == {4320}
    assert "warnings" not in json.dumps(body["identification"])


def test_stationarity_series_follow_the_script_convention(client, services):
    body = _get(client, "/api/research/stationarity/series", transformation="log_diff")
    target = services.dataset.target
    assert body["length"] == 7200
    assert body["assessment_rows"] == 5760
    assert body["values"][0] is None
    assert body["values"][1] == pytest.approx(math.log1p(target[1]) - math.log1p(target[0]), abs=0, rel=1e-15)
    assert all(value is None for value in body["rolling_mean"][:1440])
    assert body["rolling_mean"][1440] is not None
    window = np.diff(np.log1p(target[:1441]))
    assert body["rolling_variance"][1440] == pytest.approx(float(np.var(window, ddof=1)), rel=1e-9)


def test_decomposition_reports_saved_strengths(client, services):
    saved = services.artifacts.get_csv("stl_comparison")
    for method in ("additive", "log"):
        body = _get(client, "/api/research/decomposition", method=method)
        assert body["period"] == 1440
        assert body["length"] == 7200
        assert set(body["components"]) == {"observed", "trend", "seasonal", "residual"}
        assert all(len(values) == 7200 for values in body["components"].values())
        for row in body["strengths"]:
            name = "additive" if row["method"] == "additive" else "multiplicative_log_scale"
            official = saved[saved["model"] == name].iloc[0]
            assert row["trend_strength"] == float(official["trend_strength"])
            assert row["seasonal_strength"] == float(official["seasonality_strength"])
    assert _get(client, "/api/research/decomposition", method="log")["unit"].startswith("log1p")


def test_feature_selection_is_labelled_target_aligned(client, services):
    body = _get(client, "/api/research/features")
    assert body["protocol"] == "target_aligned_validation"
    assert body["raw_standardized_rank"] == 6
    assert len(body["singular_values"]) == 10
    selected = {row["horizon"]: row for row in body["selected"]}
    saved = services.artifacts.get_csv("fs_selected")
    for record in saved.to_dict(orient="records"):
        assert selected[record["horizon"]]["validation_RMSE"] == float(record["validation_RMSE"])
    assert body["pca_loadings"]["components"][0] == "PC_1"


def test_identification_preserves_gpac_and_correlation_bounds(client, services):
    body = _get(client, "/api/research/identification")
    assert body["sample"]["rows"] == 4320
    assert body["seasonal_period"] == 1440
    assert set(body["gpac"]) == {"diff", "log_diff", "double_diff", "log_double_diff"}
    for block in body["gpac"].values():
        assert len(block["values"]) == 8
        assert all(len(row) == 7 for row in block["values"])
    assert len(body["candidates"]) == 6
    correlations = _get(client, "/api/research/identification/correlations", series="log_diff")
    saved = services.artifacts.get_csv("od_correlations")
    lag0 = saved[(saved["series"] == "log_diff") & (saved["lag"] == 0)].iloc[0]
    assert correlations["n"] == int(lag0["overlap_pairs"])
    assert correlations["bound"] == pytest.approx(1.96 / math.sqrt(correlations["n"]))
    assert max(correlations["pacf"]["lags"]) == 60
    assert 1440 in correlations["acf"]["lags"]


def test_selection_pool_and_reference_baselines(client, services):
    body = _get(client, "/api/research/selection")
    eligible = [row for row in body["rows"] if row["eligible"]]
    assert len(eligible) == 9
    assert [row["model"] for row in body["rows"] if row["selected"]] == [SELECTED_MODEL]
    assert all(row["family"] != "Baseline" for row in eligible)
    assert body["criterion"] == services.artifacts.get_json("forecast_summary")["selection_rule"]

    strict = _get(client, "/api/comparison", protocol="strict_validation", horizon="15")
    assert strict["selection_pool_size"] == 9
    assert strict["selection_criterion"].startswith("Minimum strict Day 4 15-minute RMSE")
    assert strict["reference"]["baseline"] == "SES 0.2"
    assert strict["reference"]["improvement_percent"] == pytest.approx(1.292468592742296, abs=1e-12)
    baselines = [row for row in strict["rows"] if row["role"] == "baseline"]
    assert baselines and not any(row["selection_pool"] for row in baselines)
    retained = [row for row in strict["rows"] if row["details"].get("retained_specification")]
    assert [row["model"] for row in retained] == ["OLS backward"]

    later = _get(client, "/api/comparison", protocol="strict_validation", horizon="60")
    assert later["reference"]["baseline"] == "Seasonal naive"
    assert later["reference"]["improvement_percent"] < 0


def test_test_comparisons_keep_unfavorable_results(client):
    rolling = _get(client, "/api/comparison", protocol="strict_test_rolling", horizon="15")
    rows = [row for row in rolling["rows"] if not row["redundant"]]
    sarima = next(row for row in rows if row["selected"])
    regression = next(row for row in rows if row["model"] == "OLS backward")
    assert round(sarima["metrics"]["RMSE"], 2) == 33316.06
    assert regression["metrics"]["RMSE"] < sarima["metrics"]["RMSE"]
    assert regression["role"] == "comparator"
    assert rolling["reference"]["improvement_percent"] == pytest.approx(0.607349422775039, abs=1e-12)

    hour = _get(client, "/api/comparison", protocol="strict_test_rolling", horizon="60")
    assert hour["reference"]["improvement_percent"] < 0
    fixed = _get(client, "/api/comparison", protocol="fixed_origin_test", horizon="1440")
    assert round(fixed["reference"]["improvement_percent"], 2) == -91.84
    for body in (rolling, hour, fixed):
        originals = {(row["model"], row["scale"]): row for row in body["rows"] if not row["redundant"]}
        for row in body["rows"]:
            if row["redundant"]:
                assert row["duplicate_of"]
                assert row["source"] != row["duplicate_of"]
        assert any(row["role"] == "selected" for row in originals.values())


def test_fixed_origin_trajectories_reproduce_published_rmse(client, services):
    body = _get(client, "/api/research/fixed-origin")
    assert body["origin"] == "2024-05-15T23:59:00Z"
    assert body["steps"] == 1440
    paths = {item["model"]: item["values"] for item in body["trajectories"]}
    metrics = services.artifacts.get_csv("test_metrics")
    fixed = metrics[metrics["mode"] == "fixed"]
    for model in (SELECTED_MODEL, "Seasonal naive"):
        expected = float(fixed[fixed["model"] == model].iloc[0]["RMSE"])
        assert _rmse(body["actual"], paths[model]) == pytest.approx(expected, rel=1e-9)
    assert round(_rmse(body["actual"], paths[SELECTED_MODEL]), 2) == 81294.15
    assert round(_rmse(body["actual"], paths["Seasonal naive"]), 2) == 42375.21
    holt = services.artifacts.get_csv("hw_metrics")
    expected = float(holt[(holt["evaluation"] == "test") & (holt["model"] == "Selected Holt-Winters")].iloc[0]["RMSE"])
    assert _rmse(body["actual"], paths["Selected Holt-Winters"]) == pytest.approx(expected, rel=1e-9)
    assert len(body["lead_blocks"]) == 4
    assert "not prediction intervals" in body["lead_block_note"]


def test_parameter_sets_stay_distinct(client):
    body = _get(client, "/api/research/parameters")
    operational = {row["parameter"]: row for row in body["operational"]["parameters"]}
    validation = {row["parameter"]: row for row in body["validation"]["parameters"]}
    for name, value in EXPECTED_OPERATIONAL.items():
        assert operational[name]["estimate"] == pytest.approx(value, abs=1e-12)
    for name, value in EXPECTED_VALIDATION.items():
        assert validation[name]["estimate"] == pytest.approx(value, abs=1e-12)
    for row in list(operational.values()) + list(validation.values()):
        assert row["ci_low"] < row["estimate"] < row["ci_high"]
    assert body["operational"]["fit_through"] == "2024-05-15T23:59:00Z"
    assert body["validation"]["fit_through"] == "2024-05-14T23:59:00Z"
    assert body["operational"]["covariance"]["parameters"] == ["theta1", "Phi1"]
    assert "not forecast prediction intervals" in body["interval_note"]
    assert len(body["retained"]) == 9


def test_residual_autocorrelations_reproduce_published_q_statistics(client, services):
    whiteness = services.artifacts.get_csv("whiteness")
    stats = services.artifacts.get_csv("rd_innovation_statistics")
    for scale, model in RETAINED_MODELS:
        body = _get(client, "/api/research/residuals/series", scale=scale, model=model)
        training = body["training"]
        official = stats[(stats["scale"] == scale) & (stats["model"] == model) & (stats["variant"] == "original")]
        assert training["n"] == int(official.iloc[0]["n"])
        sse = float(np.sum(np.square(training["values"])))
        assert sse == pytest.approx(float(official.iloc[0]["SSE"]), rel=1e-9)
        rows = whiteness[
            (whiteness["scale"] == scale)
            & (whiteness["model"] == model)
            & (whiteness["variant"] == "original")
            & (whiteness["series"] == "validation_operational_one_step")
        ]
        validation = body["validation"]
        assert validation["n"] == 1440
        for record in rows.to_dict(orient="records"):
            lag = int(record["lag"])
            q = validation["n"] * float(np.sum(np.square(validation["acf"][:lag])))
            assert q == pytest.approx(float(record["Q"]), rel=1e-8)
    selected = _get(client, "/api/research/residuals")
    rejected = [
        row
        for row in selected["whiteness"]
        if row["model"] == SELECTED_MODEL and row["scale"] == "raw" and row["variant"] == "original"
    ]
    assert rejected and all(row["Q_p"] < 0.05 for row in rejected)


def test_estimation_and_box_jenkins_payloads(client):
    estimation = _get(client, "/api/research/estimation")
    assert estimation["traces"]
    assert all(trace["relative_sse"][0] == 1.0 for trace in estimation["traces"])
    chosen = {}
    for row in estimation["multistart"]:
        chosen.setdefault((row["scale"], row["model"]), 0)
        chosen[(row["scale"], row["model"])] += int(row["selected"])
    assert set(chosen.values()) == {1}

    bj = _get(client, "/api/research/box-jenkins")
    assert bj["input"] == "conversation_request_count"
    assert bj["retained_model"] == "BJ(0,0,0,5,1)"
    assert bj["ccf"]["raw"]["lags"][0] == -60 and bj["ccf"]["raw"]["lags"][-1] == 60
    assert bj["ccf_bound"] == pytest.approx(1.96 / math.sqrt(bj["ccf_n"]))
    innovations = _get(client, "/api/research/box-jenkins/innovations", scale="raw")
    assert innovations["validation"]["n"] == 1440
    assert innovations["fit"]["n"] == bj["ccf_n"]
    assert len(innovations["fit"]["ccf"]) == 241


def test_missing_research_artifact_is_reported_without_paths(client, services, monkeypatch):
    def missing(key):
        raise ArtifactUnavailable(key)

    monkeypatch.setattr(services.research, "_cache", {})
    monkeypatch.setattr(services.artifacts, "get_csv", missing)
    monkeypatch.setattr(services.artifacts, "get_json", missing)
    response = client.get("/api/research/parameters")
    assert response.status_code == 503
    body = response.get_json()
    assert body["error"]["code"] == "artifact_unavailable"
    text = response.get_data(as_text=True)
    assert "C:\\" not in text and "Traceback" not in text
