"""Turns text into meaning vectors for Ink's related writing.

POST /embed  {"texts": ["..."]}  ->  {"model": "...", "vectors": [[...1024 numbers...]]}

A text longer than the model reads at once (512 tokens) is read in parts and the parts' vectors
are averaged (see parts.py), so the whole of a long piece counts, not only its opening.
Send X-Embedder-Priority: high for live search requests so they run ahead of the background queue.
GET  /health                     ->  {"ok": true, "model": "..."}
GET  /metrics                    ->  {"rss_mb": ..., "in_flight": ..., "waiting_high": ..., "waiting_normal": ...}

Listens on localhost unless EMBEDDER_HOST says otherwise (a private Tailscale or internal network
address, never a public one). When EMBEDDER_SECRET is set, every POST /embed and GET /metrics
request must carry it in the X-Embedder-Secret header; a non-local address without a secret refuses
to start. Uses BGE-M3, run locally behind Waitress.
"""
import hmac
import json
import os
import re
import resource
import sys
import time

from huggingface_hub import snapshot_download
from huggingface_hub.utils import disable_progress_bars, enable_progress_bars
from sentence_transformers import SentenceTransformer
from transformers.utils import logging as hf_logging
import waitress

from gate import PriorityGate
from parts import join_vectors, split_parts
from ui import download_progress, format_duration, log, paint, spinner

MODEL = "BAAI/bge-m3"
# The full commit, so the weights can never change under the same name. It is BAAI's model as
# converted to safetensors (pull request 130 on the model page): weights that cannot run code when
# loaded. Checked against the official commit 5617a9f61b028005a4858fdac845db406aefb181: every other
# file is byte-identical and the vectors are the same.
REVISION = "9a0624b896d81da7492a910ffa53731274b6cf3d"
HOST = os.environ.get("EMBEDDER_HOST", "127.0.0.1")
PORT = int(os.environ.get("EMBEDDER_PORT", "8001"))
THREADS = int(os.environ.get("EMBEDDER_THREADS", "8"))
MAX_TEXTS = 32
MAX_CHARS = 20000
MAX_BODY = 1_000_000
SECRET = os.environ.get("EMBEDDER_SECRET", "")

if HOST not in ("127.0.0.1", "localhost", "::1") and len(SECRET) < 16:
    raise SystemExit("EMBEDDER_SECRET (16+ characters) is required when listening on " + HOST)

hf_logging.disable_progress_bar()
hf_logging.set_verbosity_error()
disable_progress_bars()


def load_model():
    """Load cached weights offline when present; download once only when missing and allowed."""
    started = time.monotonic()
    source = "offline"
    try:
        with spinner(f"Loading {MODEL} ({REVISION[:8]})..."):
            loaded = SentenceTransformer(MODEL, revision=REVISION, local_files_only=True, model_kwargs={"use_safetensors": True})
    except OSError:
        if os.environ.get("HF_HUB_OFFLINE") == "1":
            raise
        source = "download"
        log("INFO", "Weights not cached yet; downloading once (~2 GB)...")
        with download_progress() as tqdm_cls:
            if tqdm_cls is not None:
                enable_progress_bars()
            try:
                snapshot_download(MODEL, revision=REVISION, tqdm_class=tqdm_cls)
            finally:
                disable_progress_bars()
        with spinner(f"Loading {MODEL} ({REVISION[:8]})..."):
            loaded = SentenceTransformer(MODEL, revision=REVISION, local_files_only=True, model_kwargs={"use_safetensors": True})
    loaded.max_seq_length = 512
    elapsed = format_duration(time.monotonic() - started)
    log("INFO", f"Model ready (cache={source}, device={loaded.device}, took {elapsed})")
    return loaded


model = None
# The server answers requests on worker threads (the background queue and a search can arrive
# together), but the model runs one encode at a time so concurrent calls do not crash on Apple's
# GPU or contend for CPU threads. Search requests jump ahead of waiting background jobs.
encode_gate = PriorityGate()


def get_model():
    global model
    if model is None:
        model = load_model()
    return model


def embed(texts, *, high: bool = False):
    """One normalised vector per text; a long text is read in parts (see parts.py)."""
    loaded = get_model()
    split = [split_parts(t[:MAX_CHARS], loaded.tokenizer) for t in texts]
    every_part = [part for parts, _ in split for part in parts]
    if high or len(every_part) == 1:
        with encode_gate.turn(high=high):
            vectors = loaded.encode(every_part, normalize_embeddings=True)
    else:
        vectors = []
        for part in every_part:
            with encode_gate.turn():
                vectors.append(loaded.encode([part], normalize_embeddings=True)[0])
    out, at = [], 0
    for parts, counts in split:
        if len(parts) == 1:
            out.append(vectors[at])
        else:
            out.append(join_vectors(vectors[at : at + len(parts)], counts))
        at += len(parts)
    return [v.tolist() for v in out]


STATUS_TEXT = {
    200: "200 OK",
    400: "400 Bad Request",
    401: "401 Unauthorized",
    404: "404 Not Found",
    413: "413 Content Too Large",
}

REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


def _request_id(environ):
    raw = environ.get("HTTP_X_REQUEST_ID", "")
    return raw if REQUEST_ID_RE.match(raw) else None


def _rss_mb():
    """Current resident memory in MiB (falls back to peak RSS off Linux)."""
    try:
        with open("/proc/self/status", "r", encoding="ascii") as handle:
            for line in handle:
                if line.startswith("VmRSS:"):
                    parts = line.split()
                    if len(parts) >= 2:
                        return round(int(parts[1]) / 1024, 1)
    except OSError:
        pass
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    divisor = 1024 * 1024 if sys.platform == "darwin" else 1024
    return round(rss / divisor, 1)


def _json_response(start_response, status, body, *, request_id=None, no_store=False):
    data = json.dumps(body).encode()
    headers = [("Content-Type", "application/json"), ("Content-Length", str(len(data)))]
    if request_id:
        headers.append(("X-Request-Id", request_id))
    if no_store:
        headers.append(("Cache-Control", "no-store"))
    start_response(STATUS_TEXT[status], headers)
    return [data]


def _log_request(method, path, status, started, detail="", request_id=None):
    """Log request metadata only (method, path, status, counts, duration); never writer text."""
    ms = int((time.monotonic() - started) * 1000)
    level = "WARN" if status >= 400 else "INFO"
    status_tone = "green" if status < 400 else "yellow" if status < 500 else "red"
    parts = [part for part in (f"req_id={request_id}" if request_id else "", detail) if part]
    suffix = f" {' '.join(parts)}" if parts else ""
    log(level, f"{method} {path} {paint(str(status), status_tone)}{suffix} {paint(f'{ms}ms', 'dim')}")


def app(environ, start_response):
    started = time.monotonic()
    method = environ.get("REQUEST_METHOD", "")
    path = environ.get("PATH_INFO", "")
    req_id = _request_id(environ)

    if method == "GET" and path == "/health":
        return _json_response(start_response, 200, {"ok": True, "model": MODEL}, request_id=req_id)

    if method == "GET" and path == "/metrics":
        if SECRET and not hmac.compare_digest(environ.get("HTTP_X_EMBEDDER_SECRET", ""), SECRET):
            _log_request(method, path, 401, started, request_id=req_id)
            return _json_response(start_response, 401, {"error": "unauthorized"}, request_id=req_id, no_store=True)
        return _json_response(
            start_response,
            200,
            {"rss_mb": _rss_mb(), **encode_gate.stats()},
            request_id=req_id,
            no_store=True,
        )

    if method != "POST" or path != "/embed":
        _log_request(method, path, 404, started, request_id=req_id)
        return _json_response(start_response, 404, {"error": "not found"}, request_id=req_id)

    if SECRET and not hmac.compare_digest(environ.get("HTTP_X_EMBEDDER_SECRET", ""), SECRET):
        _log_request(method, path, 401, started, request_id=req_id)
        return _json_response(start_response, 401, {"error": "unauthorized"}, request_id=req_id)

    raw_length = environ.get("CONTENT_LENGTH") or ""
    if raw_length:
        try:
            length = int(raw_length)
        except ValueError:
            _log_request(method, path, 400, started, request_id=req_id)
            return _json_response(start_response, 400, {"error": f'send {{"texts": [1 to {MAX_TEXTS} strings]}}'}, request_id=req_id)
        if length < 0:
            _log_request(method, path, 400, started, request_id=req_id)
            return _json_response(start_response, 400, {"error": f'send {{"texts": [1 to {MAX_TEXTS} strings]}}'}, request_id=req_id)
        if length > MAX_BODY:
            _log_request(method, path, 413, started, request_id=req_id)
            return _json_response(start_response, 413, {"error": "too large"}, request_id=req_id)
        raw = environ["wsgi.input"].read(length)
    else:
        raw = environ["wsgi.input"].read(MAX_BODY + 1)
        if len(raw) > MAX_BODY:
            _log_request(method, path, 413, started, request_id=req_id)
            return _json_response(start_response, 413, {"error": "too large"}, request_id=req_id)

    try:
        texts = json.loads(raw)["texts"]
        ok = isinstance(texts, list) and 0 < len(texts) <= MAX_TEXTS and all(isinstance(t, str) for t in texts)
    except (ValueError, KeyError, TypeError):
        ok = False
    if not ok:
        _log_request(method, path, 400, started, request_id=req_id)
        return _json_response(start_response, 400, {"error": f'send {{"texts": [1 to {MAX_TEXTS} strings]}}'}, request_id=req_id)

    high = environ.get("HTTP_X_EMBEDDER_PRIORITY", "").lower() == "high"
    vectors = embed(texts, high=high)
    priority = "high" if high else "normal"
    _log_request(method, path, 200, started, f"priority={priority} texts={len(texts)}", request_id=req_id)
    return _json_response(start_response, 200, {"model": MODEL, "vectors": vectors}, request_id=req_id)


if __name__ == "__main__":
    get_model()
    auth = "on" if SECRET else "off"
    log("INFO", f"Listening on {paint(f'http://{HOST}:{PORT}', 'bold')} (threads={THREADS}, auth={auth})")
    try:
        waitress.serve(app, host=HOST, port=PORT, threads=THREADS, max_request_body_size=MAX_BODY, ident=None)
    except KeyboardInterrupt:
        pass
    finally:
        log("INFO", "Embedder stopped")
