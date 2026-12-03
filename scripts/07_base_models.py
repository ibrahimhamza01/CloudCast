"""CloudCast baseline forecasting: validation selection and held-out testing.

Run from project root: python scripts/07_base_models.py
Days 1-3: initial history; Day 4: validation; Day 5: testing.
Rolling forecasts are issued after minute t and predict Y[t+h].
The separate fixed-origin experiment predicts all 1440 test minutes at once.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
TARGET = "total_generated_tokens"
M = 1440
HORIZONS = (1, 15, 30, 60)
PRIMARY = 15
WINDOWS = (2, 3, 5, 10, 15, 30, 60, 120, 240, 720, 1440)
ALPHAS = (.01, .025, .05, .075, .1, .15, .2, .3, .4, .5, .7, .9, 1.)
CORE = ["Average", "Naive", "Drift", "Seasonal naive"]
ALL = CORE + [f"SMA {w}" for w in WINDOWS] + [f"SES {a:g}" for a in ALPHAS]


def resolve(path):
    path = Path(path)
    return path if path.is_absolute() else ROOT / path


def load_data(path):
    df = pd.read_csv(path, usecols=["minute", TARGET])
    df["minute"] = pd.to_datetime(df.minute, utc=True, errors="raise")
    df[TARGET] = pd.to_numeric(df[TARGET], errors="raise")
    df = df.sort_values("minute").reset_index(drop=True)
    y = df[TARGET].to_numpy(dtype=float)
    if (len(y) != 5*M or df.minute.isna().any() or df.minute.duplicated().any()
            or not df.minute.diff().dropna().eq(pd.Timedelta(minutes=1)).all()
            or not np.isfinite(y).all() or (y < 0).any()):
        raise ValueError("Expected five complete days of nonnegative, finite, one-minute observations.")
    return df


def metrics(actual, pred):
    e = actual - pred
    return {"MAE": float(np.mean(np.abs(e))),
            "RMSE": float(np.sqrt(np.mean(e**2))),
            "sMAPE": float(np.mean(200*np.abs(e)/np.maximum(np.abs(actual)+np.abs(pred), 1e-8))),
            "Bias": float(np.mean(e))}


def forecast(y, origin, lead, models):
    """Causal states, indexed only at the origin (zero-based). No clipping."""
    origin = np.asarray(origin, dtype=int)
    lead = np.broadcast_to(np.asarray(lead, dtype=int), origin.shape)
    if np.any(origin < M-1) or np.any(origin >= len(y)) or np.any(lead < 1):
        raise ValueError("Invalid forecast origin or lead")
    c = np.r_[0., np.cumsum(y)]
    result = {}
    for name in models:
        if name == "Average":
            p = c[origin+1]/(origin+1)
        elif name == "Naive":
            p = y[origin]
        elif name == "Drift":
            p = y[origin]+lead*(y[origin]-y[0])/origin
        elif name == "Seasonal naive":
            p = y[origin-M+1+(lead-1)%M]
        elif name.startswith("SMA "):
            w = int(name.split()[1])
            p = (c[origin+1]-c[origin+1-w])/w
        elif name.startswith("SES "):
            a = float(name.split()[1])
            levels = pd.Series(y).ewm(alpha=a, adjust=False).mean().to_numpy()
            p = levels[origin]
        else:
            raise ValueError(f"Unknown model: {name}")
        if not np.isfinite(p).all():
            raise ValueError(f"Nonfinite forecasts: {name}")
        result[name] = p
    return result


def evaluate(df, start, end, models, evaluation, fixed=False, strict=False, save_paths=True):
    y = df[TARGET].to_numpy(dtype=float)
    rows, paths = [], []
    for h in ((M,) if fixed else HORIZONS):
        target = np.arange(start + (h-1 if strict and not fixed else 0), end)
        origin = np.full(len(target), start-1) if fixed else target-h
        lead = target-origin
        for name, p in forecast(y, origin, lead, models).items():
            actual = y[target]
            rows.append(dict(evaluation=evaluation, horizon=h, model=name, n=len(target),
                             **metrics(actual, p)))
            if save_paths:
                paths.append(pd.DataFrame({"evaluation": evaluation, "horizon": h,
                    "lead": lead, "model": name,
                    "origin_minute": df.minute.iloc[origin].array,
                    "target_minute": df.minute.iloc[target].array,
                    "actual": actual, "prediction": p}))
    return pd.DataFrame(rows), pd.concat(paths, ignore_index=True) if paths else None


def select_models(frame, horizon):
    sub = frame[frame.horizon == horizon]
    selected = CORE.copy()
    for prefix in ("SMA ", "SES "):
        selected.append(sub[sub.model.str.startswith(prefix)]
                        .sort_values(["RMSE", "model"]).iloc[0].model)
    return selected


def selected_rows(frame, models):
    return frame[frame.model.isin(models)].copy()


def save_plot(fig, path):
    fig.tight_layout()
    fig.savefig(path, dpi=180, bbox_inches="tight")
    plt.close(fig)


def plot_tuning(val, out):
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.5))
    for ax, prefix, params, xlabel in [(axes[0], "SMA ", WINDOWS, "Window (minutes)"),
                                       (axes[1], "SES ", ALPHAS, "Smoothing coefficient (alpha)")]:
        for h in HORIZONS:
            scores = val[val.horizon == h].set_index("model").RMSE
            ax.plot(params, [scores[f"{prefix}{p:g}"] for p in params], marker="o", label=f"{h} min")
        ax.set(xscale="log", xlabel=xlabel, ylabel="Validation RMSE (tokens/minute)",
               title=prefix.strip()+" parameter sensitivity")
        ax.grid(alpha=.2); ax.legend()
    save_plot(fig, out / "tuning.png")


def plot_rmse(metrics_frame, out):
    fig, ax = plt.subplots(figsize=(10, 5))
    for name, group in metrics_frame.query("evaluation == 'test'").groupby("model", sort=False):
        group = group.sort_values("horizon")
        ax.plot(group.horizon, group.RMSE, marker="o", label=name)
    ax.set(title="Rolling-origin baseline performance on the test day", xlabel="Forecast horizon (minutes)",
           ylabel="Test RMSE (tokens/minute)", xticks=HORIZONS)
    ax.grid(alpha=.2); ax.legend(ncol=2)
    save_plot(fig, out / "rolling_rmse.png")


def plot_forecasts(paths, h, title, path):
    subset = paths[(paths.evaluation == "test") & (paths.horizon == h)]
    fig, ax = plt.subplots(figsize=(13, 5))
    actual = subset.drop_duplicates("target_minute").sort_values("target_minute")
    ax.plot(actual.target_minute, actual.actual, color="black", alpha=.65, lw=.9, label="Actual")
    # Keep all methods, with distinct line styles for nearly overlapping naive and drift.
    for model, group in subset.groupby("model", sort=False):
        ax.plot(group.target_minute, group.prediction, label=model, lw=1,
                linestyle="--" if model == "Drift" else "-")
    ax.set(title=title, xlabel="Time (UTC)", ylabel="Generated tokens/minute")
    ax.legend(ncol=3, fontsize=9); ax.grid(alpha=.2)
    fig.autofmt_xdate()
    save_plot(fig, path)


def best_baselines(val, test):
    result = {}
    for h, group in val.groupby("horizon"):
        winner = group.sort_values(["RMSE", "model"]).iloc[0]
        t = test[test.horizon == h].set_index("model")
        row = t.loc[winner.model]
        result[str(h)] = {"model": winner.model, "validation_RMSE": float(winner.RMSE),
                          "test_RMSE": float(row.RMSE), "test_n": int(row.n),
                          "test_RMSE_improvement_vs_naive_percent": float(100*(1-row.RMSE/t.loc["Naive", "RMSE"]))
                          if t.loc["Naive", "RMSE"] > 0 else None}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-file", default=ROOT / "data/processed/azure_llm_one_minute.csv")
    parser.add_argument("--output-dir", default=ROOT / "outputs/base_models")
    args = parser.parse_args()
    df = load_data(resolve(args.input_file))
    out = resolve(args.output_dir)
    out.mkdir(parents=True, exist_ok=True)
    train = df.iloc[:4*M]

    # Select every hyperparameter without using the test day.
    v, _ = evaluate(train, 3*M, 4*M, ALL, "validation", save_paths=False)
    fv, _ = evaluate(train, 3*M, 4*M, ALL, "validation", fixed=True, save_paths=False)
    rolling_models = select_models(v, PRIMARY)
    fixed_models = select_models(fv, M)
    rv, rvp = evaluate(train, 3*M, 4*M, rolling_models, "validation")
    fval, fvp = evaluate(train, 3*M, 4*M, fixed_models, "validation", fixed=True)
    # Only validation-selected models are evaluated on Day 5. Earliest origin is the final training minute.
    rt, rtp = evaluate(df, 4*M, 5*M, rolling_models, "test", strict=True)
    ft, ftp = evaluate(df, 4*M, 5*M, fixed_models, "test", fixed=True)
    rm = pd.concat([rv, rt], ignore_index=True)
    fm = pd.concat([fval, ft], ignore_index=True)
    rp = pd.concat([rvp, rtp], ignore_index=True)
    fp = pd.concat([fvp, ftp], ignore_index=True)

    # Causality check: perturb observations after an origin and verify identical forecasts.
    y = df[TARGET].to_numpy(dtype=float)
    origin = np.array([4*M-1])
    altered = y.copy(); altered[origin[0]+1:] += 999999
    for h in HORIZONS + (M,):
        a = forecast(y, origin, h, ALL)
        b = forecast(altered, origin, h, ALL)
        if not all(np.array_equal(a[k], b[k]) for k in a):
            raise RuntimeError("Causality check failed")

    for name, frame in [("rolling_validation_candidates", v), ("fixed_validation_candidates", fv),
                        ("rolling_metrics", rm), ("fixed_origin_metrics", fm),
                        ("rolling_forecasts", rp), ("fixed_origin_forecasts", fp)]:
        frame.to_csv(out / f"{name}.csv", index=False)
    plot_tuning(v, out)
    plot_rmse(rm, out)
    plot_forecasts(rp, PRIMARY, "Rolling 15-minute baseline forecasts — test day", out / "rolling_15min_forecast.png")
    plot_forecasts(fp, M, "Fixed-origin 1440-step baseline forecasts — test day", out / "fixed_origin_forecast.png")

    summary = {"initial_history_rows": 3*M, "validation_rows": M, "training_rows": 4*M,
               "test_rows": M, "primary_horizon": PRIMARY, "seasonal_period": M,
               "rolling_horizons": list(HORIZONS), "candidate_models": len(ALL),
               "sma_windows": list(WINDOWS), "ses_alphas": list(ALPHAS),
               "selection_rule": "Day 4 RMSE; select one SMA and one SES at 15 minutes for all rolling horizons; separate selection for fixed-origin full day; best baseline per task by validation RMSE",
               "rolling_models": rolling_models, "fixed_origin_models": fixed_models,
               "rolling_baselines": best_baselines(rv, rt), "fixed_origin_baselines": best_baselines(fval, ft),
               "evaluation_notes": ["Validation is target-aligned, including forecasts originating before Day 4 with fixed candidate parameters and causal states.",
                   "Test rolling origins begin no earlier than the final training minute; earlier test targets are excluded for h>1.",
                   "Rolling states update with observations available at each origin; no test hyperparameter tuning.",
                   "Fixed-origin forecasts use no observations from their evaluation day.",
                   "Bias = mean(actual - prediction). No clipping is applied.",
                   "Fixed-origin horizon column is the path length; lead gives individual forecast step.",
                   "Only one validation and one test day; overlapping errors are dependent."],
               "causality_check": "PASS"}
    (out / "summary.json").write_text(json.dumps(summary, indent=2, allow_nan=False)+"\n", encoding="utf-8")
    print("Rolling selected models:", rolling_models)
    print("Fixed-origin selected models:", fixed_models)
    for split in ("validation", "test"):
        print(f"\nRolling {split} RMSE:")
        print(rm[rm.evaluation == split].pivot(index="model", columns="horizon", values="RMSE").round(3).to_string())
    print("\nFixed-origin metrics:\n", fm.round(3).to_string(index=False))
    print("\nCausality check: PASS\nOutputs:", out)


if __name__ == "__main__":
    main()
