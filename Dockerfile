# ---- 1. Build the web interface ----
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- 2. Python backend ----
FROM python:3.12-slim
# cpu (default) or e.g. cu126 for an NVIDIA GPU (see docker-compose.gpu.yml)
ARG TORCH_INDEX=cpu
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
# TORCH_INDEX=cpu for the small CPU build; "default" = PyPI's build, which includes NVIDIA CUDA support on Linux.
RUN if [ "$TORCH_INDEX" = "default" ]; then pip install --no-cache-dir torch torchaudio; \
    else pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/${TORCH_INDEX}; fi
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY --from=web /web/dist /app/frontend/dist

ENV CRATE_DATA_DIR=/data \
    TORCH_HOME=/data/models \
    CRATE_FRONTEND_DIST=/app/frontend/dist
VOLUME /data
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
