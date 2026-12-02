# embedder

A small local service that turns text into meaning vectors (BGE-M3, 1024 numbers each). The API's
background worker calls it after a piece is saved.

```bash
python3.11 -m venv .venv && source .venv/bin/activate
pip install --require-hashes -r requirements.txt
python server.py
```

The packages are locked with hashes for Python 3.11 (`requirements.txt`, made from `requirements.in`).

The model reads at most 512 tokens at a time. A longer text is read in parts of up to 500 tokens and
the parts' vectors are averaged, weighted by their length (`parts.py`), so the whole of a long piece
counts. A text that fits is read whole.

It runs behind Waitress (`EMBEDDER_THREADS`, default `8`) and listens on `127.0.0.1:8001` (`EMBEDDER_HOST`, `EMBEDDER_PORT`). The first start downloads the model (about 2 GB); subsequent starts load the cached weights offline without calling Hugging Face. Set `HF_HUB_OFFLINE=1` to forbid downloads even if the cache is empty.

Search requests send `X-Embedder-Priority: high` so they run ahead of waiting background jobs (`gate.py`).

To listen anywhere but localhost (a private Tailscale address or a private network name, never a public one; the API must list that name in `EMBEDDER_PRIVATE_HOSTS`), set `EMBEDDER_SECRET` (16+ characters) here and the same value for the API; the embedder refuses to start without it. Requests over 1 MB are refused. The model is pinned to one full commit, with safetensors weights (they cannot run code when loaded).

```bash
curl -s localhost:8001/health
curl -s localhost:8001/embed -d '{"texts":["a quiet morning"]}' | head -c 120
```

## Tests

`test_gate.py` checks priority ordering and mutual exclusion without loading the model. `test_server.py` checks Waitress routes, auth, body limits, and search-before-queue over HTTP without loading the model. `test_parts.py` checks the part splitting with the model's own tokenizer. `test_model.py` checks the
embedder with the real model through Waitress: vector size and length, same text same
vector, close meanings closer, priority header, oversized body, bad requests and a wrong secret refused, a text that fits gets the
vector the model gives it whole, and the end of a long piece counts.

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
It listens on `0.0.0.0:8001`, so it needs `EMBEDDER_SECRET`, and keeps the model in `/models`.
When `requirements.txt` changes, remake both Linux lists too (the commands are at their tops).

## After the way vectors are made changes

Make every piece's vector again with the API's command (it needs `EMBEDDER_URL` and logs piece ids only):

```bash
pnpm --filter @ink/api embed:rebuild
```
