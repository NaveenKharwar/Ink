# embedder

A small local service that turns text into meaning vectors (EmbeddingGemma 2, 768 numbers each, text-only). The API's
background worker calls it after a piece is saved.

```bash
python3.11 -m venv .venv && source .venv/bin/activate
pip install --require-hashes -r requirements.txt
EMBEDDER_SECRET=replace-with-at-least-16-chars python gemma_service.py
```

The packages are locked with hashes for Python 3.11 (`requirements.txt`, made from `requirements.in`).

The model reads up to 512 tokens per passage (`tokenBudget: 512`, `overlapTokens: 64`) and produces separate
`document` and `memory` vectors for each passage (`gemma.py`).

It runs behind Waitress (`GEMMA_CPU_THREADS`, default `2`) and listens on `127.0.0.1:8001` (`EMBEDDER_HOST`, `EMBEDDER_PORT`).
The first start downloads the pinned files (about 1.5 GB) listed in `gemma-checksums.json`, checks every SHA-256 digest,
and stores them under `HF_HOME` (`/models` in Docker). Subsequent starts verify checksums and load offline without calling Hugging Face.
Set `HF_HUB_OFFLINE=1` to forbid downloads even if the cache is empty.

Search requests run ahead of waiting background jobs (`gate.py`).

`EMBEDDER_SECRET` (16+ characters) is required on both the embedder and the API; `/embed-v2` and `/passages-v2` reject
requests without it. `GET /health` returns service status and `configurationId` for container health checks.
Requests over 1 MB are refused. Weights use `safetensors` only.

## Tests

`test_gate.py` checks priority ordering and mutual exclusion without loading the model.
`test_gemma.py` checks task prompts, UTF-16 passage spans, limits, and checksum verification without loading the model.
`test_gemma_service.py` checks Waitress HTTP routes, auth, body limits, and error redaction without loading the model.
`test_gemma_model.py` checks the real pinned EmbeddingGemma 2 model through Waitress: health, auth, 768-dim unit vectors,
semantic ordering, and multi-passage coverage of a long piece.

```bash
pip install --require-hashes --no-deps -r requirements-dev.txt
pytest -v
```

CI runs `pytest -v` inside the Docker `test` stage, on Intel and on ARM, when a pull request changes
the embedder (`.github/workflows/embedder.yml`).

## Docker

`Dockerfile` builds the embedder for Linux (build it from the repository root; `compose.yaml` and
[docs/docker.md](../../docs/docker.md) run it). It installs the same versions with hashes, torch as its CPU-only
build: `requirements-ci.txt` on Intel machines, `requirements-arm64.txt` on ARM (Apple silicon, ARM servers).
It listens on `0.0.0.0:8001`, requires `EMBEDDER_SECRET`, and keeps the model in `/models`.
When `requirements.txt` changes, remake both Linux lists too (the commands are at their tops).
