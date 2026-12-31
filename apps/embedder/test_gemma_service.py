import io
import json

from gemma_service import create_app


SECRET = "synthetic-private-service-secret"


class Encoder:
    configuration_id = "a" * 64

    def embed(self, task, texts):
        if task == "failure":
            raise RuntimeError("SYNTHETIC_PRIVATE_FAILURE_191")
        return {"configurationId": self.configuration_id, "task": task, "vectors": []}

    def passages(self, text, title):
        return {"configurationId": self.configuration_id, "passages": []}


def call(app, payload=None, path="/embed-v2", secret=SECRET, method="POST", length=None):
    raw = json.dumps(payload).encode() if payload is not None else b""
    environ = {
        "REQUEST_METHOD": method, "PATH_INFO": path, "HTTP_X_EMBEDDER_SECRET": secret,
        "CONTENT_LENGTH": str(len(raw)) if length is None else str(length), "wsgi.input": io.BytesIO(raw),
    }
    status = []
    body = b"".join(app(environ, lambda code, headers: status.append(code)))
    return int(status[0].split()[0]), json.loads(body)


def test_authentication_and_identity():
    app = create_app(Encoder(), SECRET)
    assert call(app, {"task": "query", "texts": ["fixture"]}, secret="wrong")[0] == 401
    assert call(app, path="/health", method="GET", secret="")[1]["configurationId"] == Encoder.configuration_id
    assert call(app, {"task": "query", "texts": ["fixture"]})[0] == 200
    assert call(app, path="/embed")[0] == 404


def test_body_limits_and_unknown_fields():
    app = create_app(Encoder(), SECRET)
    assert call(app, length=1_000_001)[0] == 413
    assert call(app, length=-1)[0] == 400
    assert call(app, length="invalid")[0] == 400
    assert call(app, {"task": "query", "texts": [], "configurationId": "caller-controlled"})[0] == 400
    assert call(app, [])[0] == 400


def test_native_failure_exposes_no_private_exception(capsys):
    app = create_app(Encoder(), SECRET)
    status, payload = call(app, {"task": "failure", "texts": ["SYNTHETIC_PRIVATE_QUERY"]})
    assert status == 500
    assert payload == {"error": "inference_failed"}
    output = capsys.readouterr()
    assert "SYNTHETIC_PRIVATE" not in output.out + output.err
