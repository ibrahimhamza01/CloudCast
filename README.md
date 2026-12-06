# CloudCast

CloudCast is an interactive research application for forecasting Large Language Model (LLM) inference workloads using statistical time-series models and historical Microsoft Azure inference traces.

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

The project combines statistical time-series analysis with an interactive web application for exploring data, generating forecasts, comparing models, and examining statistical diagnostics.

## Application Features

| Page | Description |
|---|---|
| Home | Project overview, research findings, and forecast preview |
| Forecast | Custom forecasting horizons, rolling backtesting, fixed-origin forecasting, and historical replay |
| Explore Data | Interactive workload visualization, descriptive statistics, daily patterns, correlation analysis, and CSV exports |
| Statistical Analysis | Stationarity testing, decomposition, feature selection, and model-order identification |
| Model Performance | Forecasting accuracy comparisons across models and prediction horizons |
| Model Diagnostics | Parameter estimates, confidence intervals, covariance matrices, residual analysis, and Box–Jenkins diagnostics |
| About the Research | Research methodology, findings, limitations, references, and the academic report |

## Dataset

CloudCast uses the [Microsoft Azure LLM Inference Trace 2024](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2024.md), containing historical request-level observations from code-completion and conversational LLM inference services.

| Property | Value |
|---|---|
| Source | Microsoft Azure |
| Observation period | May 12–16, 2024 (UTC) |
| Sampling frequency | 1 minute |
| Total observations | 7,200 |
| Numerical variables | 10 |
| Target variable | `total_generated_tokens` |
| Training observations | 5,760 |
| Testing observations | 1,440 |
| Primary forecast horizon | 15 minutes |
| Dataset license | CC BY 4.0 |

Request counts, context tokens, and generated tokens are aggregated according to the UTC arrival minute of each request.

Generated-token demand serves as a proxy for inference workload rather than a direct measurement of GPU utilization.

## Research Pipeline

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

| Period | Observations | Purpose |
|---|---:|---|
| Days 1–3 | 4,320 | Initial model estimation |
| Day 4 | 1,440 | Validation and model selection |
| Days 1–4 | 5,760 | Final parameter re-estimation |
| Day 5 | 1,440 | Rolling and fixed-origin test evaluation |

The final model was selected using strict 15-minute rolling-origin validation RMSE among nine retained statistical candidates.

Earlier baseline and regression experiments examined Day 5. However, the final test evaluation did not change the selected model or its parameters.

## Final Forecasting Model

The selected model is **SARIMA(0,1,1)(1,0,0)[1440]**, fitted on the original generated-token scale using the Levenberg–Marquardt algorithm.

### Estimated Parameters

| Parameter | Estimate | Standard Error | 95% Confidence Interval |
|---|---:|---:|---|
| Nonseasonal MA coefficient | -0.728971 | 0.010428 | [-0.749414, -0.708527] |
| Seasonal AR coefficient | 0.056779 | 0.016172 | [0.025073, 0.088485] |

### Forecast Function

For forecasting horizons between 1 and 1,440 minutes:

```text
Y_hat(t+h | t) = Y(t)
              + 0.056779 × [Y(t+h-1440) - Y(t-1440)]
              - 0.728971 × e(t)
```

Where:

- `Y(t)` is the observed generated-token demand at time t.
- `h` is the forecast horizon in minutes.
- `e(t)` is the latest estimated innovation.
- `1440` is the daily seasonal period.

The application generates forecasts using frozen model parameters and observations available at the selected forecast origin. Parameters are not re-estimated during user interactions.

## Results

### Test Forecasting Performance

| Evaluation | SARIMA RMSE | Reference Baseline | Baseline RMSE | Improvement |
|---|---:|---|---:|---:|
| 1-minute rolling | 25,134.09 | SES(0.20) | 25,314.12 | +0.71% |
| 15-minute rolling | 33,316.06 | SES(0.20) | 33,519.64 | +0.61% |
| 30-minute rolling | 39,656.35 | SES(0.20) | 40,249.42 | +1.47% |
| 60-minute rolling | 52,059.44 | Seasonal naive | 43,059.49 | -20.90% |
| 1,440-step fixed-origin | 81,294.15 | Seasonal naive | 42,375.21 | -91.84% |

RMSE is measured in generated tokens per minute. Positive improvement indicates a reduction in forecasting error relative to the validation-selected baseline.

### Key Findings

- First differencing produces a stationary series suitable for ARMA-based modeling.
- STL decomposition identifies substantial trend and daily seasonal structure.
- The selected SARIMA model achieves a 15-minute validation RMSE of 29,080.59, improving upon SES by 1.29%.
- SARIMA remains competitive at short rolling forecast horizons.
- Multiple linear regression achieves a slightly lower 15-minute test RMSE than the selected SARIMA model.
- Seasonal naive and Holt-Winters provide better full-day fixed-origin forecasts.

### Limitations

- Only five consecutive days of observations are available.
- Residual whiteness tests indicate unexplained temporal dependence.
- Improvements over simpler forecasting methods are modest.
- The selected model struggles with sudden workload spikes and extended forecasting horizons.
- Forecasts provide point estimates rather than prediction intervals.
- Generated-token demand does not directly measure GPU utilization or infrastructure capacity.
- Repeated validation and earlier examination of the test dataset limit generalizability.

## Technology Stack

| Component | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite |
| Routing and state management | React Router, TanStack Query |
| Visualization | Plotly |
| Mathematical rendering | KaTeX |
| Typography | Geist |
| Backend | Python, Flask, Gunicorn |
| Statistical analysis | NumPy, pandas, SciPy, Statsmodels, Scikit-learn |
| Research visualizations | Matplotlib |
| Deployment | Render |

## Architecture

```mermaid
flowchart TD
    A[Azure LLM Inference Traces] --> B[Python Research Pipeline]
    B --> C[Processed Dataset]
    B --> D[Research Outputs and Model Parameters]
    C --> E[Flask Backend]
    D --> E
    F[SARIMA Forecast Function] --> E
    E <--> G[React Frontend]
    G --> H[CloudCast Web Application]
```

The Flask backend loads the processed dataset and saved research results. Forecasting requests use the existing implementations from Scripts 10 and 13 with frozen model coefficients.

During development, the frontend communicates with Flask through the Vite API proxy. The production application is hosted on Render.

## Repository Structure

```text
CloudCast/
├── backend/              # Flask API, runtime configuration, and tests
├── frontend/             # React and TypeScript application
├── data/
│   ├── raw/              # Original Azure request traces
│   └── processed/        # Aggregated minute-level dataset
├── outputs/              # Research results, tables, and figures
├── scripts/              # Statistical analysis and forecasting scripts
├── requirements.txt      # Research dependencies
└── README.md
```

The original request-level datasets are excluded from the public repository because of their size. The application operates using the processed dataset and saved analytical results.

## Local Development

### Prerequisites

- Python 3.12
- Node.js 24 LTS
- npm
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/ibrahimhamza01/CloudCast.git
cd CloudCast
```

### 2. Create a Python Virtual Environment

```bash
python -m venv .venv
```

Windows PowerShell:

```powershell
.\.venv\Scripts\Activate.ps1
```

macOS/Linux:

```bash
source .venv/bin/activate
```

### 3. Install Backend Dependencies

```bash
python -m pip install -r backend/requirements-dev.txt
```

### 4. Start the Flask Backend

From the repository root:

```bash
python -m flask --app backend.app:create_app run --host 127.0.0.1 --port 5000
```

### 5. Start the React Frontend

Open a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) in your browser.

## Research Reproducibility

The web application can operate without rerunning the original research pipeline.

To reproduce the statistical analysis, download the original Azure inference traces and place them in `data/raw/`:

```text
AzureLLMInferenceTrace_code_1week.csv
AzureLLMInferenceTrace_conv_1week.csv
```

Install the research dependencies:

```bash
python -m pip install -r requirements.txt
```

Run the complete research pipeline:

```bash
python scripts/run_all.py
```

The master script executes Scripts 01–15 sequentially and regenerates the processed dataset, statistical results, forecasting metrics, and figures.

### Reproducibility Note

The original research pipeline requires `project_utils.py` for Script 01 and Scikit-learn for Scripts 06 and 08.

If these dependencies are absent from the current repository checkout, restore them before executing the complete research pipeline. Neither dependency is required by the deployed forecasting runtime.

## Testing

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

The backend includes regression tests that verify agreement between the application forecast and the original 1,440-step research forecast.

Runtime files are validated against `backend/runtime_manifest.json` using file paths, byte counts, SHA-256 hashes, and required data fields.

## Deployment

CloudCast is deployed on [Render](https://render.com/).

**Production URL:** [https://cloudcast-mz1r.onrender.com/](https://cloudcast-mz1r.onrender.com/)

Application health and readiness endpoints:

- [Health](https://cloudcast-mz1r.onrender.com/api/health)
- [Readiness](https://cloudcast-mz1r.onrender.com/api/readiness)

## Research Report

The academic report documents the statistical methodology, mathematical derivations, experimental results, model diagnostics, forecasting comparisons, and conclusions.

The report is available through the **About the Research** page when the final PDF is included in the application release.

The report file is located at:

```text
frontend/public/documents/CloudCast-Final-Report.pdf
```

## Dataset Attribution

The Azure LLM Inference Trace 2024 is published by Microsoft Azure under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/).

CloudCast uses an aggregated and transformed subset of the original dataset.

**Original research publication:**

Stojkovic, J., Zhang, C., Goiri, Í., Torrellas, J., & Choukse, E. (2025). *DynamoLLM: Designing LLM Inference Clusters for Performance and Energy Efficiency*. IEEE International Symposium on High-Performance Computer Architecture (HPCA).

[https://doi.org/10.1109/HPCA61900.2025.00102](https://doi.org/10.1109/HPCA61900.2025.00102)

The dataset license applies to the Azure dataset, not necessarily to the CloudCast source code.

## References

### Research

- [Microsoft Azure LLM Inference Trace 2024](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2024.md)
- [Forecasting: Principles and Practice](https://otexts.com/fpp3/)
- [DynamoLLM Research Paper](https://doi.org/10.1109/HPCA61900.2025.00102)

### Software Documentation

- [Python](https://docs.python.org/3/)
- [NumPy](https://numpy.org/doc/)
- [pandas](https://pandas.pydata.org/docs/)
- [SciPy](https://docs.scipy.org/doc/scipy/)
- [Statsmodels](https://www.statsmodels.org/stable/)
- [Scikit-learn](https://scikit-learn.org/stable/)
- [Matplotlib](https://matplotlib.org/stable/)
- [React](https://react.dev/)
- [TypeScript](https://www.typescriptlang.org/docs/)
- [Vite](https://vite.dev/)
- [Plotly.js](https://plotly.com/javascript/)
- [Flask](https://flask.palletsprojects.com/)
- [Gunicorn](https://docs.gunicorn.org/)
- [Render](https://render.com/docs)

## Acknowledgments

Special thanks to Dr. Reza Jafari for his instruction and guidance throughout DATS 6313, and to Microsoft Azure and the DynamoLLM research team for publishing the inference workload dataset.

## Author

**Syed Ibrahim Hamza**  
The George Washington University

[GitHub](https://github.com/ibrahimhamza01) | [CloudCast](https://cloudcast-mz1r.onrender.com/)

---

Developed for DATS 6313 — Time Series Analysis and Modeling, Fall 2026.
