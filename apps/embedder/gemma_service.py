import hmac
import json
import os
import threading
from pathlib import Path

from gemma import GemmaEncoder, load_text_model


def create_app(encoder, secret):
    if len(secret) < 16:
        raise ValueError("Inference authentication is required.")
    slots = threading.BoundedSemaphore(4)
    statuses = {200: "OK", 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 413: "Content Too Large", 500: "Internal Server Error", 503: "Service Unavailable"}

    def respond(start_response, status, body):
        raw = json.dumps(body, allow_nan=False).encode()
        start_response(f"{status} {statuses[status]}", [("Content-Type", "application/json"), ("Content-Length", str(len(raw))), ("Cache-Control", "no-store")])
        return [raw]

    def app(environ, start_response):
        if not hmac.compare_digest(environ.get("HTTP_X_EMBEDDER_SECRET", ""), secret):
            return respond(start_response, 401, {"error": "unauthorized"})
        path = environ.get("PATH_INFO", "")
        method = environ.get("REQUEST_METHOD", "")
        if path == "/health" and method == "GET":
            return respond(start_response, 200, {"ok": True, "configurationId": encoder.configuration_id})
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
    configuration = json.loads(Path(os.environ["GEMMA_CONFIGURATION"]).read_text())
    checksums = json.loads(Path(os.environ["GEMMA_ASSET_CHECKSUMS"]).read_text())
    secret = os.environ["EMBEDDER_SECRET"]
    if len(secret) < 16:
        raise ValueError("Inference authentication is required.")
    threads = int(os.environ["GEMMA_CPU_THREADS"])
    if not 1 <= threads <= 4:
        raise ValueError("Invalid CPU thread budget.")
    import torch
    torch.set_num_threads(threads)
    loaded = load_text_model(os.environ["GEMMA_ASSET_DIRECTORY"], configuration, checksums)
    app = create_app(GemmaEncoder(loaded, configuration), secret)
    import waitress
    waitress.serve(app, host="127.0.0.1", port=int(os.environ["GEMMA_PORT"]), threads=4, max_request_body_size=1_000_000, ident=None)


if __name__ == "__main__":
    main()
