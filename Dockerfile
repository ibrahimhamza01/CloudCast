FROM node:24-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CLOUDCAST_ENV=production \
    MPLBACKEND=Agg \
    MPLCONFIGDIR=/tmp/cloudcast-matplotlib \
    TMPDIR=/tmp \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    NUMEXPR_NUM_THREADS=1 \
    BLIS_NUM_THREADS=1

WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt \
    && groupadd --system cloudcast \
    && useradd --system --gid cloudcast --no-create-home cloudcast \
    && install -d -m 0700 -o cloudcast -g cloudcast "$MPLCONFIGDIR"

COPY backend/ backend/
COPY data/ data/
COPY outputs/ outputs/
COPY scripts/ scripts/
COPY --from=frontend /build/dist/ frontend/dist/

USER cloudcast
RUN python -m backend.deployment --image
EXPOSE 10000
CMD ["gunicorn", "--config", "backend/gunicorn.conf.py", "backend.app:create_app()"]
