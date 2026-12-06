# CloudCast

CloudCast is an interactive research application for forecasting Large Language Model (LLM) inference workloads using statistical time-series models and historical Microsoft Azure inference traces.

The application provides an interactive environment for workload forecasting, exploratory data analysis, statistical analysis, model comparison, and diagnostic evaluation.

**Live Application:** [https://cloudcast-mz1r.onrender.com/](https://cloudcast-mz1r.onrender.com/)

## Project Information

| | |
|---|---|
| Author | Syed Ibrahim Hamza |
| University | The George Washington University |
| Course | DATS 6313 — Time Series Analysis and Modeling |
| Instructor | Dr. Reza Jafari |
| Semester | Fall 2026 |

## Overview

LLM inference workloads fluctuate throughout the day, creating challenges for infrastructure provisioning and resource allocation. CloudCast investigates whether historical generated-token demand can be used to anticipate future inference workloads and support capacity planning.

The project evaluates classical statistical forecasting methods, selects a model based on chronological validation performance, and presents the research findings through an interactive web application.

## Application Features

| Page | Description |
|---|---|
| **Home** | Project overview, research findings, and an interactive forecast preview. |
| **Forecast** | Custom forecasting horizons, fixed-origin predictions, rolling backtesting, and historical replay. |
| **Explore Data** | Interactive workload visualizations, descriptive statistics, daily patterns, correlation analysis, and CSV exports. |
| **Statistical Analysis** | Stationarity testing, time-series decomposition, feature selection, and model-order identification. |
| **Model Performance** | Forecasting accuracy comparisons across models, horizons, and evaluation protocols. |
| **Model Diagnostics** | Parameter estimates, confidence intervals, covariance matrices, residual analysis, and Box–Jenkins diagnostics. |
| **About the Research** | Research methodology, objectives, findings, limitations, references, and the final research report. |

## Dataset

The project uses the [Microsoft Azure LLM Inference Trace 2024](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2024.md), which contains historical request-level observations from code-completion and conversational LLM inference services.

| Property | Description |
|---|---|
| Source | Microsoft Azure |
| Observation period | May 12–16, 2024 (UTC) |
| Sampling frequency | 1 minute |
| Total observations | 7,200 |
| Workload variables | 10 |
| Target variable | Total generated tokens per minute |
| Training observations | 5,760 |
| Testing observations | 1,440 |
| Primary forecast horizon | 15 minutes |
| Dataset license | CC BY 4.0 |

Request counts, context tokens, and generated tokens are aggregated according to the UTC arrival minute of each request.

Generated-token demand is used as a proxy for inference workload rather than a direct measurement of GPU utilization.

## Research Methodology

The statistical analysis consists of fifteen sequential stages:

| Step | Analysis |
|---|---|
| 01 | Dataset construction and preprocessing |
| 02 | Exploratory data analysis |
| 03 | Stationarity analysis |
| 04 | STL time-series decomposition |
| 05 | Holt-Winters exponential smoothing |
| 06 | Feature selection and dimensionality reduction |
| 07 | Baseline forecasting models |
| 08 | Multiple linear regression |
| 09 | ARMA, ARIMA, and SARIMA order determination |
| 10 | Levenberg–Marquardt parameter estimation |
| 11 | Box–Jenkins modeling |
| 12 | Residual analysis and diagnostic testing |
| 13 | Forecast function development |
| 14 | Final model selection |
| 15 | h-step-ahead predictions |

### Evaluation Design

A chronological evaluation procedure was used to preserve temporal ordering.

| Period | Observations | Purpose |
|---|---:|---|
| Days 1–3 | 4,320 | Initial model estimation |
| Day 4 | 1,440 | Model validation and selection |
| Days 1–4 | 5,760 | Final model parameter re-estimation |
| Day 5 | 1,440 | Rolling and fixed-origin test evaluation |

The final model was selected using strict 15-minute rolling-origin validation RMSE. Earlier baseline and regression experiments examined the test day, but the final test evaluation did not change the selected model.

## Final Forecasting Model

The selected forecasting model is:

$$
\text{SARIMA}(0,1,1)(1,0,0)_{1440}
$$

The model was fitted on the original generated-token scale using the Levenberg–Marquardt algorithm.

### Estimated Parameters

| Parameter | Estimate |
|---|---:|
| Nonseasonal MA coefficient | -0.728971 |
| Seasonal AR coefficient | 0.056779 |
| Seasonal period | 1,440 minutes |

### Forecast Function

For forecasting horizons between 1 and 1,440 minutes:

$$
\hat{Y}_{t+h\mid t}
=
Y_t
+
0.056779(Y_{t+h-1440}-Y_{t-1440})
-
0.728971e_t
$$

The application generates forecasts using frozen model parameters and observations available at the selected forecast origin. Model parameters are not re-estimated during user interactions.

## Key Results

### Test Forecasting Performance

| Evaluation | SARIMA RMSE | Reference Baseline | Baseline RMSE | Improvement |
|---|---:|---|---:|---:|
| 1-minute rolling | 25,134.09 | SES | 25,314.12 | +0.71% |
| 15-minute rolling | 33,316.06 | SES | 33,519.64 | +0.61% |
| 30-minute rolling | 39,656.35 | SES | 40,249.42 | +1.47% |
| 60-minute rolling | 52,059.44 | Seasonal naïve | 43,059.49 | -20.90% |
| 1,440-step fixed-origin | 81,294.15 | Seasonal naïve | 42,375.21 | -91.84% |

Positive improvement indicates a reduction in RMSE relative to the validation-selected baseline.

The selected SARIMA model achieved the lowest 15-minute validation RMSE among the nine retained statistical candidates. It remains competitive at short rolling horizons but struggles with longer-horizon and fixed-origin forecasting.

### Limitations

- The dataset contains only five consecutive days of observations.
- Residual whiteness tests indicate remaining temporal dependence.
- The model struggles to anticipate sudden workload spikes.
- Improvements over simple exponential smoothing are modest.
- Multiple linear regression achieves a lower 15-minute test RMSE than the selected SARIMA model.
- Forecasts are point estimates without prediction intervals.
- Generated-token demand does not directly measure GPU utilization or infrastructure capacity.
- Repeated validation and earlier examination of the test dataset limit generalizability.

## Technology Stack

### Frontend

- React
- TypeScript
- Vite
- React Router
- TanStack Query
- Plotly
- KaTeX
- Geist

### Backend

- Python
- Flask
- Gunicorn
- NumPy
- pandas
- SciPy
- Statsmodels

### Research and Statistical Analysis

- Python
- Matplotlib
- Scikit-learn
- Statsmodels
- SciPy
- NumPy
- pandas

### Deployment

- Docker
- Render

## Application Architecture

```mermaid
flowchart TD
    A[Azure LLM Inference Traces] --> B[Python Research Pipeline]
    B --> C[Processed Dataset]
    B --> D[Statistical Results and Model Parameters]
    C --> E[Flask API]
    D --> E
    F[SARIMA Forecast Function] --> E
    E <--> G[React Frontend]
    G --> H[Interactive Dashboard]
```

The Flask backend loads the processed dataset and saved analytical results and imports the existing forecasting implementations from Scripts 10 and 13.

During development, the React frontend communicates with Flask through the Vite API proxy.

In production, Gunicorn serves the compiled frontend and JSON API from the same origin within a single Docker container.

## Repository Structure

```text
CloudCast/
├── backend/                  # Flask API, configuration, and tests
├── frontend/                 # React and TypeScript application
│   ├── public/
│   │   └── documents/       # Final research report
│   └── src/
├── data/
│   ├── raw/                  # Original Azure traces (excluded)
│   └── processed/            # Aggregated minute-level dataset
├── outputs/                  # Statistical results, tables, and figures
├── scripts/                  # Research and forecasting pipeline
├── Dockerfile                # Production container configuration
├── render.yaml               # Render deployment configuration
├── requirements.txt          # Research dependencies
└── README.md
```

The original request-level traces and private report are excluded from the repository release. The application uses the processed dataset and saved research artifacts.

## Getting Started

### Prerequisites

- Python 3.12
- Node.js 24 LTS
- npm
- Git
- Docker (optional)

### 1. Clone the Repository

```bash
git clone https://github.com/ibrahimhamza01/CloudCast.git
cd CloudCast
```

### 2. Configure the Python Environment

```bash
python -m venv .venv
```

Activate the virtual environment.

**Windows PowerShell:**

```powershell
.\.venv\Scripts\Activate.ps1
```

**macOS/Linux:**

```bash
source .venv/bin/activate
```

Install the backend dependencies:

```bash
python -m pip install -r backend/requirements-dev.txt
```

### 3. Start the Backend

From the repository root:

```bash
python -m flask --app backend.app:create_app run --host 127.0.0.1 --port 5000
```

### 4. Start the Frontend

Open a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open the application at:

[http://localhost:5173](http://localhost:5173)

## Running the Research Pipeline

The dashboard can operate using the existing processed dataset and saved analytical results without rerunning the statistical analysis.

To reproduce the original research, obtain the following files from the Azure dataset repository and place them inside `data/raw/`:

```text
AzureLLMInferenceTrace_code_1week.csv
AzureLLMInferenceTrace_conv_1week.csv
```

Install the research dependencies:

```bash
python -m pip install -r requirements.txt
```

Execute the numbered research scripts sequentially from 01 through 15.

> **Reproducibility note:** The current research release requires the original `project_utils.py` helper used by Script 01. Scikit-learn is also required by Scripts 06 and 08 but is missing from the original root requirements file. Restore these dependencies before attempting a complete research pipeline execution. Neither is required by the deployed forecasting runtime.

## Testing and Verification

### Backend

From the repository root:

```bash
python -m backend.deployment --check
python -m pytest backend/tests
```

### Frontend

```bash
cd frontend
npm ci
npx tsc -p tsconfig.app.json --noEmit --incremental false
npx tsc -p tsconfig.node.json --noEmit --incremental false
npm run lint
npm run build
```

The backend includes regression tests to verify that the application reproduces the original 1,440-step forecast.

Runtime artifacts are validated against `backend/runtime_manifest.json` using file paths, byte counts, SHA-256 hashes, and required dataset fields.

To inspect the runtime inventory:

```bash
python -m backend.deployment --list
```

Following an approved runtime artifact change, regenerate the manifest using:

```bash
python -m backend.deployment --write
```

This updates the runtime inventory and generated ignore rules without modifying the original research inputs.

## Docker

Build the production image:

```bash
docker build --tag cloudcast:local .
```

Run the container:

```bash
docker run --rm --publish 127.0.0.1:10000:10000 cloudcast:local
```

The application is available at:

[http://localhost:10000](http://localhost:10000)

Verify application health and readiness:

```bash
curl --fail http://127.0.0.1:10000/api/health
curl --fail http://127.0.0.1:10000/api/readiness
```

The production container runs as a non-root user and uses Gunicorn with one worker and two threads by default.

## Deployment

CloudCast is deployed on [Render](https://render.com/) using Docker.

**Live Application:** [cloudcast-mz1r.onrender.com](https://cloudcast-mz1r.onrender.com/)

The `render.yaml` file defines the Render Blueprint configuration.

To deploy a separate instance:

1. Push the reviewed release branch to GitHub.
2. Open the Render Dashboard.
3. Select **New → Blueprint**.
4. Connect the repository and select the release branch.
5. Review the Docker web service configuration.
6. Deploy the application.
7. Verify the readiness endpoint, frontend routes, and forecasting functionality.

Automatic deployments are disabled in the Blueprint configuration.

## Research Report

The final academic report documents the complete statistical methodology, mathematical derivations, experimental results, model diagnostics, forecasting comparisons, and conclusions.

The report can be accessed through the **About the Research** page of the deployed application when the approved PDF is included in the release.

To include the report in a production build, place it at:

```text
frontend/public/documents/CloudCast-Final-Report.pdf
```

## Dataset Attribution

The Azure LLM Inference Trace 2024 is published by Microsoft Azure under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/).

CloudCast uses an aggregated and transformed subset of the original dataset.

**Original research publication:**

Stojkovic, J., Zhang, C., Goiri, Í., Torrellas, J., & Choukse, E. (2025). *DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency*. IEEE International Symposium on High-Performance Computer Architecture (HPCA).

[https://doi.org/10.1109/HPCA61900.2025.00102](https://doi.org/10.1109/HPCA61900.2025.00102)

The CC BY 4.0 license applies to the Azure dataset and should not be interpreted as a license for the entire CloudCast source code.

## References and Resources

- [Microsoft Azure LLM Inference Trace 2024](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2024.md)
- [Forecasting: Principles and Practice](https://otexts.com/fpp3/)
- [Python Documentation](https://docs.python.org/3/)
- [NumPy Documentation](https://numpy.org/doc/)
- [pandas Documentation](https://pandas.pydata.org/docs/)
- [SciPy Documentation](https://docs.scipy.org/doc/scipy/)
- [Statsmodels Documentation](https://www.statsmodels.org/stable/)
- [Scikit-learn Documentation](https://scikit-learn.org/stable/)
- [Matplotlib Documentation](https://matplotlib.org/stable/)
- [React Documentation](https://react.dev/)
- [TypeScript Documentation](https://www.typescriptlang.org/docs/)
- [Vite Documentation](https://vite.dev/)
- [Plotly.js Documentation](https://plotly.com/javascript/)
- [Flask Documentation](https://flask.palletsprojects.com/)
- [Gunicorn Documentation](https://docs.gunicorn.org/)
- [Docker Documentation](https://docs.docker.com/)
- [Render Documentation](https://render.com/docs)

## Acknowledgments

- **Dr. Reza Jafari** — Instruction and guidance in Time Series Analysis and Modeling.
- **The George Washington University** — Academic support and research environment.
- **Microsoft Azure** — Publication of the LLM inference workload dataset.
- **DynamoLLM research team** — Original inference workload research and dataset contribution.

## Author

**Syed Ibrahim Hamza**

The George Washington University

[GitHub](https://github.com/ibrahimhamza01) · [CloudCast Live Application](https://cloudcast-mz1r.onrender.com/)

---

Developed as the final research project for DATS 6313 — Time Series Analysis and Modeling, Fall 2026.
