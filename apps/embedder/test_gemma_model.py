"""Real-model integration tests for EmbeddingGemma 2 through the service."""
import json
import math
import os
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import waitress

from gemma import REVISION, GemmaEncoder, configuration_id, load_text_model
from gemma_service import create_app, ensure_assets

ROOT = Path(__file__).resolve().parent
SECRET = "ci-gemma-test-secret-0123456789"


def cosine(a, b):
    return sum(x * y for x, y in zip(a, b))


class GemmaRealModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        configuration = json.loads((ROOT / "gemma-configuration.json").read_text(encoding="utf-8"))
        checksums = json.loads((ROOT / "gemma-checksums.json").read_text(encoding="utf-8"))
        explicit_dir = os.environ.get("GEMMA_ASSET_DIRECTORY")
        hf_home = Path(os.environ.get("HF_HOME") or (Path.home() / ".cache" / "huggingface"))
        asset_dir = ensure_assets(Path(explicit_dir) if explicit_dir else hf_home / f"embeddinggemma-2-{REVISION}", checksums)
        loaded = load_text_model(asset_dir, configuration, checksums)
        cls.configuration_id = configuration_id(configuration)
        cls.encoder = GemmaEncoder(loaded, configuration)
        cls.server = waitress.create_server(
            create_app(cls.encoder, SECRET),
            host="127.0.0.1",
            port=0,
            threads=2,
            max_request_body_size=1_000_000,
            ident=None,
        )
        cls.port = cls.server.effective_port
        cls.thread = threading.Thread(target=cls.server.run, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.close()

    def _post(self, path, payload, secret=SECRET):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Embedder-Secret": secret},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.load(resp)

    def test_health_and_auth(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=5) as resp:
            self.assertEqual(json.load(resp), {"ok": True, "configurationId": self.configuration_id})
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post("/embed-v2", {"task": "query", "texts": ["quiet rain"]}, secret="wrong-secret")
        self.assertEqual(ctx.exception.code, 401)

    def test_one_normalised_vector_of_768_per_text_in_order(self):
        out = self._post("/embed-v2", {"task": "query", "texts": ["quiet morning", "invoice spreadsheet"]})
        self.assertEqual(out["configurationId"], self.configuration_id)
        self.assertEqual(out["task"], "query")
        self.assertEqual(len(out["vectors"]), 2)
        for vector in out["vectors"]:
            self.assertEqual(len(vector), 768)
            norm = math.sqrt(sum(v * v for v in vector))
            self.assertAlmostEqual(norm, 1.0, places=3)

    def test_close_meanings_are_closer_than_far_ones(self):
        out = self._post(
            "/embed-v2",
            {
                "task": "query",
                "texts": [
                    "sadness after a long silence",
                    "quiet grief when nobody speaks",
                    "router reset password settings",
                ],
            },
        )
        a, b, c = out["vectors"]
        self.assertGreater(cosine(a, b), cosine(a, c))

    def test_long_piece_produces_multiple_passages_covering_the_end(self):
        long_text = ("The lantern flickered beside the wooden door during the monsoon. " * 60) + "Final lighthouse beacon."
        out = self._post("/passages-v2", {"text": long_text, "title": "Lantern"})
        self.assertEqual(out["configurationId"], self.configuration_id)
        document_passages = [p for p in out["passages"] if p["task"] == "document"]
        memory_passages = [p for p in out["passages"] if p["task"] == "memory"]
        self.assertGreater(len(document_passages), 1)
        self.assertEqual(len(document_passages), len(memory_passages))
        self.assertEqual(document_passages[-1]["end"], len(long_text.encode("utf-16-le")) // 2)
