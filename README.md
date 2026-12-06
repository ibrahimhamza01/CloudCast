# CloudCast

CloudCast is an interactive research application for forecasting large language model inference workload. It was developed by Syed Ibrahim Hamza for DATS 6313, Time Series Analysis and Modeling, at The George Washington University, taught by Dr. Reza Jafari.

## Application

| Page | What it shows |
| --- | --- |
| Home | Dataset overview, research findings, and a historical forecast preview |
| Forecast | Point forecasts from frozen parameters, a published day-ahead path, rolling backtests, and historical replay |
| Explore Data | Workload series, daily patterns, relationships, exact records, and CSV exports |
| Statistical Analysis | Stationarity tests, decomposition, regression features, and model-order identification |
| Model Performance | Strict validation, rolling test, and fixed-origin results by protocol |
| Model Diagnostics | Coefficients, residual tests, estimation, and Box–Jenkins diagnostics |
| About the Research | Research design, findings, limitations, citations, and the research report |

The frontend uses React, TypeScript, Vite, React Router, TanStack Query, Plotly, KaTeX, and Geist. Flask loads the processed series and saved research results and calls the existing forecast function from scripts 10 and 13 with frozen coefficients. Development uses the Vite API proxy. Production uses one Gunicorn process group in one container and serves the compiled frontend and JSON API from the same origin.

About the Research is the website’s entry point for viewing and downloading the final academic report. The production release requires the approved PDF at `frontend/public/documents/CloudCast-Final-Report.pdf`. Vite copies it to `/documents/CloudCast-Final-Report.pdf` during the build.

## Dataset and attribution

Microsoft Azure publishes the [Azure LLM Inference Trace 2024](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2024.md) under [Creative Commons Attribution 4.0 International](https://github.com/Azure/AzurePublicDataset/blob/master/LICENSE). CloudCast selects the common May 12–16, 2024 UTC window from the code and conversation traces and aggregates each request and its context and generated-token counts by request arrival minute. There are 7,200 observations. The timestamps identify request arrival bins. Individual token generation times are unavailable.

Cite Jovan Stojkovic, Chaojie Zhang, Íñigo Goiri, Josep Torrellas, and Esha Choukse, [DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency](https://arxiv.org/abs/2408.00741), IEEE HPCA 2025. See the [dataset notice](data/ATTRIBUTION.md) for sharing and attribution information. Explorer downloads contain subsets or aggregates of the processed trace. Derivative analytical exports document their evaluation protocols on their source pages. The dataset license applies to the dataset.

## Research design and findings

- The target is combined generated-token demand. Earlier work explored raw and log transformations. The selected operational model is raw-scale SARIMA(0,1,1)(1,0,0)[1440].
- Days 1–3 supplied the candidate fits. The lowest strict Day 4 RMSE at 15 minutes selected the model from nine retained statistical candidates. Earlier baseline and regression experiments examined Day 5. The final Day 5 evaluation did not reselect the model.
- The selected model was refit through 23:59 UTC on May 15, 2024. The distinct validation and operational estimates are saved. The application never refits them.
- Day 5 rolling 15-minute RMSE was 0.61% lower than SES 0.2. RMSE was 20.90% higher than seasonal naive at 60 minutes with rolling origins and 91.84% higher at 1,440 minutes from one fixed origin.
- RMSE, MAE, and bias use generated tokens per minute. sMAPE and relative improvement are percentages. Rolling evaluation starts from successive origins. Fixed-origin evaluation follows a single forecast path.
- Residual whiteness is rejected. Forecasts use the conditional expectation of zero for future innovations and provide point estimates only. Parameter confidence intervals describe fitted coefficients. The five observed days cannot establish general long-term workload patterns or validate a capacity plan. GPU utilization, infrastructure capacity, and hardware requirements need separate measurements.

## Repository layout

| Path | Contents |
| --- | --- |
| `frontend/` | React application and npm lockfile |
| `backend/` | Flask API, runtime manifest, Gunicorn defaults, and tests |
| `scripts/` | Original research scripts. The application imports scripts 10 and 13 |
| `data/processed/` | Canonical minute-level dataset and sanitized metadata |
| `outputs/` | Saved analytical files selected by the backend artifact registry |
| `Dockerfile`, `render.yaml` | Single-container build and Render Blueprint |

Raw request traces and the private report are excluded from the repository release and Docker build context.

## Local development

Use Python 3.12 and Node.js 24 LTS. Create an isolated environment and install the pinned backend dependencies from the repository root.

```sh
python -m venv .venv
# POSIX
. .venv/bin/activate
# Windows PowerShell, instead of the POSIX command
# .\.venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements-dev.txt
python -m flask --app backend.app:create_app run --host 127.0.0.1 --port 5000
```

In a second terminal, run:

```sh
cd frontend
npm ci
npm run dev
```

Open the Vite address printed in the terminal, normally `http://127.0.0.1:5173`.

## Verification

From the repository root with the Python environment active:

```sh
python -m backend.deployment --check
python -m pytest backend/tests
```

From `frontend/` with the lockfile dependencies installed:

```sh
npx tsc -p tsconfig.app.json --noEmit --incremental false
npx tsc -p tsconfig.node.json --noEmit --incremental false
npm run lint
npm run build
```

On Windows, if the checkout path contains shell metacharacters such as `&` and npm script shims fail, invoke the same tools directly from `frontend/`:

```powershell
node node_modules/eslint/bin/eslint.js .
node node_modules/typescript/bin/tsc -b
node node_modules/vite/bin/vite.js build
```

The original 1,440-step forecast regression compares the runtime forecast with saved predictions at `rtol=1e-11` and `atol=1e-6`. The deployment check compares exact paths, byte counts, and SHA-256 values against `backend/runtime_manifest.json` and validates required dataset and artifact fields. Run `python -m backend.deployment --list` for the runtime paths. After an approved inventory or metadata change, `python -m backend.deployment --write` refreshes the lock and the generated Git and Docker ignore rules. This does not rewrite research inputs.

## Docker and hosting

Build from a clean release checkout on a system with Docker.

```sh
docker build --tag cloudcast:local .
docker run --rm --publish 127.0.0.1:10000:10000 cloudcast:local
curl --fail http://127.0.0.1:10000/api/health
curl --fail http://127.0.0.1:10000/api/readiness
```

The image validates all runtime files and frontend build references. Readiness checks their integrity at startup. The container runs as a non-root user. Gunicorn binds to `0.0.0.0` on `PORT` (default `10000`) with one worker and two threads. `WEB_CONCURRENCY`, `GUNICORN_THREADS`, and `GUNICORN_TIMEOUT` control the server, and the numerical libraries default to one thread each. Measure idle and warmed memory and startup on the target platform before adjusting resources.

For Render, push the reviewed release branch only when authorized. In the Render Dashboard, select **New → Blueprint**, connect the repository, and select that branch and the root `render.yaml`. Review the plan and confirm that the preview contains only the free Docker web service `cloudcast`. Creating the Blueprint starts the initial deployment. Once ready, use the service’s assigned URL to check the readiness endpoint, deep links, and forecasts. Automatic deploys are disabled in the Blueprint. The same Docker image can run on Cloud Run, which supplies `PORT`.

[Render Blueprint reference](https://render.com/docs/blueprint-spec) · [Docker on Render](https://render.com/docs/docker) · [Render web services](https://render.com/docs/web-services)

## Original research reproducibility

The saved figures and results let the application run without rebuilding the research. The tracked version of script 01 imports `project_utils.py`, which is absent from the repository. Scripts 06 and 08 import `scikit-learn`, which is absent from the original root `requirements.txt`. For a separate reproducibility pass, restore the original helper or its equivalent and validate the original `scikit-learn` version in an isolated research environment before rerunning the pipeline. The dashboard runtime imports scripts 10 and 13 and needs neither dependency.

