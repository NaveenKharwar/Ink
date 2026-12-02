"""Checks the embedder with the real model through Waitress: pytest -v test_model.py
Loads BGE-M3 at the pinned revision (about 2 GB on first run)."""
import http.client
import json
import threading
import unittest
import urllib.error
import urllib.request

import numpy as np
from waitress.server import create_server

import server


class Embedder(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.get_model()
        cls.httpd = create_server(server.app, host="127.0.0.1", port=0, threads=4, max_request_body_size=server.MAX_BODY, ident=None)
        def run_server():
            try:
                cls.httpd.run()
            except OSError:
                pass
        cls.thread = threading.Thread(target=run_server, daemon=True)
        cls.thread.start()
        cls.port = cls.httpd.effective_port
        cls.base = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.task_dispatcher.shutdown()
        cls.httpd.close()
        cls.thread.join(timeout=5)

    def post(self, body, headers=None, path="/embed"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        request = urllib.request.Request(self.base + path, data=data, headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as err:
            return err.code, json.load(err)

    def embed(self, texts, headers=None):
        status, body = self.post({"texts": texts}, headers=headers)
        self.assertEqual(status, 200)
        return np.asarray(body["vectors"])

    def test_health_names_the_model(self):
        with urllib.request.urlopen(self.base + "/health") as response:
            self.assertEqual(json.load(response), {"ok": True, "model": "BAAI/bge-m3"})

    def test_unknown_path_is_not_found(self):
        status, body = self.post({"texts": ["a"]}, path="/other")
        self.assertEqual(status, 404)
        self.assertIn("error", body)

    def test_one_normalised_vector_of_1024_per_text_in_order(self):
        texts = ["The kettle sang while the rain kept on.", "चाय की खुशबू और बारिश की आवाज़", "a"]
        vectors = self.embed(texts)
        self.assertEqual(vectors.shape, (3, 1024))
        np.testing.assert_allclose(np.linalg.norm(vectors, axis=1), 1, atol=1e-5)
        np.testing.assert_allclose(self.embed([texts[1]])[0], vectors[1], atol=1e-5)

    def test_high_priority_header_returns_the_same_vector(self):
        text = "Morning light on the river and the boats waiting."
        normal = self.embed([text])[0]
        high = self.embed([text], headers={"X-Embedder-Priority": "high"})[0]
        np.testing.assert_allclose(normal, high, atol=1e-6)

    def test_the_same_text_gives_the_same_vector(self):
        text = "Morning light on the river and the boats waiting."
        np.testing.assert_allclose(self.embed([text])[0], self.embed([text])[0], atol=1e-6)

    def test_close_meanings_are_closer_than_far_ones(self):
        rain, storm, taxes = self.embed(["Rain fell all night on the tin roof.", "A storm poured water over the house until dawn.", "Fill in the tax form before the end of the year."])
        self.assertGreater(float(rain @ storm), float(rain @ taxes) + 0.1)

    def test_bad_requests_are_refused(self):
        for body in [{"texts": []}, {"texts": "one"}, {"texts": [1]}, {"words": ["a"]}, {"texts": ["a"] * 33}, b"not json"]:
            status, answer = self.post(body)
            self.assertEqual(status, 400, body)
            self.assertIn("error", answer)

    def test_oversized_body_is_refused(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest("POST", "/embed")
            conn.putheader("Content-Type", "application/json")
            conn.putheader("Content-Length", str(server.MAX_BODY + 10))
            conn.endheaders()
            try:
                conn.send(b"a" * 1024)
            except BrokenPipeError:
                pass
            response = conn.getresponse()
            self.assertEqual(response.status, 413)
        finally:
            conn.close()

    def test_a_wrong_secret_is_refused_when_one_is_set(self):
        saved = server.SECRET
        server.SECRET = "a-secret-of-sixteen-plus"
        try:
            self.assertEqual(self.post({"texts": ["a"]})[0], 401)
            self.assertEqual(self.post({"texts": ["a"]}, {"X-Embedder-Secret": "wrong"})[0], 401)
            self.assertEqual(self.post({"texts": ["a"]}, {"X-Embedder-Secret": "a-secret-of-sixteen-plus"})[0], 200)
        finally:
            server.SECRET = saved



# A story written for these checks: it opens at a lighthouse and only its last part is about bread.
OPENING = " ".join([
    "The lighthouse keeper climbed the iron stairs every evening before the sun went down.",
    "He polished the great lens, checked the wick, and watched the grey water move under the wind.",
    "Ships passed far out, their lights small and patient, and gulls slept on the rail below him.",
] * 40)
ENDING = " ".join([
    "Years later, in a small town far from the sea, she learned to bake bread before dawn.",
    "She kneaded the dough on a floured table, let it rise under a cloth, and slid the loaves into the hot oven.",
    "The smell of fresh bread filled the street, and neighbours came with baskets for the warm crust.",
] * 14)
STORY = OPENING + "\n\n" + ENDING


class LongPieces(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.get_model()

    def encode(self, texts):
        return server.get_model().encode(texts, normalize_embeddings=True)

    def test_a_text_that_fits_gets_the_vector_the_model_gives_it_whole(self):
        short = ["The kettle sang while the rain kept on.", "चाय की खुशबू और बारिश की आवाज़"]
        np.testing.assert_allclose(np.asarray(server.embed(short)), self.encode(short), atol=1e-6)

    def test_the_end_of_a_long_piece_counts(self):
        parts, counts = server.split_parts(STORY, server.model.tokenizer)
        self.assertGreater(len(parts), 4)
        cut_at_512 = self.encode([STORY])[0]  # what the model alone reads: the opening only
        whole = np.asarray(server.embed([STORY])[0])
        bread, sea = self.encode(["baking bread at dawn", "a lighthouse keeper watching the sea"])
        self.assertGreater(float(whole @ bread), float(cut_at_512 @ bread) + 0.05)
        self.assertGreater(float(whole @ bread), 0.53)  # the search's floor for close in meaning
        self.assertAlmostEqual(float(whole @ sea), float(cut_at_512 @ sea), delta=0.05)
        self.assertAlmostEqual(float(np.linalg.norm(whole)), 1.0, places=5)

    def test_a_batch_of_short_and_long_texts_keeps_its_order(self):
        short = ["Rain on the tin roof.", "Morning fog over the river."]
        batch = np.asarray(server.embed([short[0], STORY, short[1]]))
        np.testing.assert_allclose(batch[[0, 2]], np.asarray(server.embed(short)), atol=1e-5)
        np.testing.assert_allclose(batch[1], np.asarray(server.embed([STORY])[0]), atol=1e-5)


if __name__ == "__main__":
    unittest.main()
