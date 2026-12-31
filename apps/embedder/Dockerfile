# The embedder. Build from the repo root: docker build -f apps/embedder/Dockerfile .
# Digest-pinned multi-arch python:3.11-slim (3.11.18-slim-trixie, linux/amd64 + linux/arm64).
FROM python:3.11-slim@sha256:460ebf263e489b10d56154d7e3f4380623a3dbbb28c1c71d49a0a9766864801d AS base
ARG TARGETARCH
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TOKENIZERS_PARALLELISM=false \
    HF_HOME=/models \
    EMBEDDER_HOST=0.0.0.0 \
    EMBEDDER_PORT=8001
WORKDIR /app
# The locked versions, torch as its CPU-only build, every file checked by hash: one list for Intel
# machines, one for ARM (Apple silicon, ARM servers).
COPY apps/embedder/requirements-pip.txt apps/embedder/requirements-ci.txt apps/embedder/requirements-arm64.txt ./
RUN python -m pip install --no-cache-dir --require-hashes --no-deps -r requirements-pip.txt \
 && if [ "$TARGETARCH" = "arm64" ]; then lock=requirements-arm64.txt; else lock=requirements-ci.txt; fi \
 && pip install --no-cache-dir --require-hashes --no-deps -r "$lock" \
 && pip check
COPY apps/embedder/*.py apps/embedder/gemma-*.json ./
# The model (about 1.5 GB) downloads into /models on the first start; keep it on a volume.
RUN useradd --create-home --uid 10001 embedder && mkdir -p /models && chown embedder /models

# Test stage used by CI (keeps pytest out of the production image).
FROM base AS test
COPY apps/embedder/requirements-dev.txt ./
RUN pip install --no-cache-dir --require-hashes --no-deps -r requirements-dev.txt \
 && pip check
USER embedder
CMD ["pytest", "-v"]

# Production image (default target).
FROM base AS runtime
USER embedder
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=600s \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.environ['EMBEDDER_PORT']+'/health', timeout=4)"
CMD ["python", "gemma_service.py"]
