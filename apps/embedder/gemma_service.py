import hmac
import json
import os
import threading
from pathlib import Path

from gemma import MODEL, REVISION, GemmaEncoder, load_text_model, verify_assets

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
DEFAULT_DIR = Path(__file__).resolve().parent


def ensure_assets(directory, checksums):
    """Download pinned EmbeddingGemma 2 files when missing, then verify every SHA-256 digest."""
    target = Path(directory)
    if target.exists():
        try:
            verify_assets(target, checksums)
            return target
        except (ValueError, FileNotFoundError):
            if os.environ.get("HF_HUB_OFFLINE") == "1":
                raise
    elif os.environ.get("HF_HUB_OFFLINE") == "1":
        raise FileNotFoundError(f"Model assets missing in {target} while HF_HUB_OFFLINE=1.")

    from huggingface_hub import hf_hub_download

    target.mkdir(parents=True, exist_ok=True)
    for filename in checksums:
        hf_hub_download(
            repo_id=MODEL,
            filename=filename,
            revision=REVISION,
            local_dir=str(target),
        )
    verify_assets(target, checksums)
    return target


def create_app(encoder, secret):
    if len(secret) < 16:
        raise ValueError("Inference authentication is required.")
    slots = threading.BoundedSemaphore(4)
    statuses = {
        200: "OK",
        400: "Bad Request",
        401: "Unauthorized",
        404: "Not Found",
        413: "Content Too Large",
        500: "Internal Server Error",
        503: "Service Unavailable",
    }

    def respond(start_response, status, body):
        raw = json.dumps(body, allow_nan=False).encode()
        start_response(
            f"{status} {statuses[status]}",
            [
                ("Content-Type", "application/json"),
                ("Content-Length", str(len(raw))),
                ("Cache-Control", "no-store"),
            ],
        )
        return [raw]

    def app(environ, start_response):
        path = environ.get("PATH_INFO", "")
        method = environ.get("REQUEST_METHOD", "")
        if path == "/health" and method == "GET":
            return respond(start_response, 200, {"ok": True, "configurationId": encoder.configuration_id})
        if not hmac.compare_digest(environ.get("HTTP_X_EMBEDDER_SECRET", ""), secret):
            return respond(start_response, 401, {"error": "unauthorized"})
        if method != "POST" or path not in ("/embed-v2", "/passages-v2"):
            return respond(start_response, 404, {"error": "not_found"})
        if not slots.acquire(blocking=False):
            return respond(start_response, 503, {"error": "busy"})
        try:
            raw_length = environ.get("CONTENT_LENGTH", "")
            try:
                length = int(raw_length) if raw_length else 1_000_001
            except ValueError:
                return respond(start_response, 400, {"error": "invalid_request"})
            if length < 0:
                return respond(start_response, 400, {"error": "invalid_request"})
            if length > 1_000_000:
                return respond(start_response, 413, {"error": "too_large"})
            try:
                payload = json.loads(environ["wsgi.input"].read(length))
                if not isinstance(payload, dict):
                    raise ValueError()
                if path == "/embed-v2":
                    if set(payload) != {"task", "texts"}:
                        raise ValueError()
                    answer = encoder.embed(payload["task"], payload["texts"])
                else:
                    if set(payload) != {"text", "title"}:
                        raise ValueError()
                    answer = encoder.passages(payload["text"], payload["title"])
            except (ValueError, TypeError, KeyError):
                return respond(start_response, 400, {"error": "invalid_request"})
            except Exception:
                return respond(start_response, 500, {"error": "inference_failed"})
            return respond(start_response, 200, answer)
        finally:
            slots.release()

    return app


def main():
    configuration_path = Path(os.environ.get("GEMMA_CONFIGURATION", DEFAULT_DIR / "gemma-configuration.json"))
    checksums_path = Path(os.environ.get("GEMMA_ASSET_CHECKSUMS", DEFAULT_DIR / "gemma-checksums.json"))
    hf_home = Path(os.environ.get("HF_HOME") or (Path.home() / ".cache" / "huggingface"))
    asset_dir = Path(os.environ.get("GEMMA_ASSET_DIRECTORY", hf_home / f"embeddinggemma-2-{REVISION}"))
    host = os.environ.get("EMBEDDER_HOST", "127.0.0.1")
    port = int(os.environ.get("GEMMA_PORT", os.environ.get("EMBEDDER_PORT", "8001")))
    secret = os.environ.get("EMBEDDER_SECRET", "")
    if host not in LOOPBACK_HOSTS and len(secret) < 16:
        raise ValueError("EMBEDDER_SECRET (16+ characters) is required when listening outside localhost.")
    if len(secret) < 16:
        raise ValueError("Inference authentication is required.")
    threads = int(os.environ.get("GEMMA_CPU_THREADS", "2"))
    if not 1 <= threads <= 8:
        raise ValueError("Invalid CPU thread budget.")

    configuration = json.loads(configuration_path.read_text(encoding="utf-8"))
    checksums = json.loads(checksums_path.read_text(encoding="utf-8"))
    ensure_assets(asset_dir, checksums)

    import torch

    torch.set_num_threads(threads)
    loaded = load_text_model(asset_dir, configuration, checksums)
    app = create_app(GemmaEncoder(loaded, configuration), secret)
    import waitress

    waitress.serve(
        app,
        host=host,
        port=port,
        threads=4,
        max_request_body_size=1_000_000,
        ident=None,
    )


if __name__ == "__main__":
    main()
