"""Checks Waitress HTTP routes, auth, body limits, and search-before-queue without loading BGE-M3."""
import http.client
import json
import threading
import time
import unittest
from unittest import mock
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from waitress.server import create_server

import server
from gate import PriorityGate
from parts import join_vectors


class WaitressServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = create_server(server.app, host="127.0.0.1", port=0, threads=8, max_request_body_size=server.MAX_BODY, ident=None)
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

    def test_health_and_not_found(self):
        with urllib.request.urlopen(self.base + "/health") as response:
            self.assertEqual(json.load(response), {"ok": True, "model": server.MODEL})
        status, body = self.post({"texts": ["a"]}, path="/other")
        self.assertEqual(status, 404)
        self.assertIn("error", body)

    def test_metrics_reports_numeric_state_and_enforces_secret(self):
        with urllib.request.urlopen(self.base + "/metrics") as response:
            self.assertEqual(response.headers.get("Cache-Control"), "no-store")
            body = json.load(response)
            self.assertIsInstance(body["rss_mb"], (int, float))
            self.assertGreaterEqual(body["rss_mb"], 0)
            self.assertEqual(body["in_flight"], 0)
            self.assertEqual(body["waiting_high"], 0)
            self.assertEqual(body["waiting_normal"], 0)

        saved = server.SECRET
        server.SECRET = "a-secret-of-sixteen-plus"
        try:
            with self.assertRaises(urllib.error.HTTPError) as denied:
                urllib.request.urlopen(self.base + "/metrics")
            self.assertEqual(denied.exception.code, 401)
            denied.exception.close()

            req = urllib.request.Request(self.base + "/metrics", headers={"X-Embedder-Secret": "a-secret-of-sixteen-plus"})
            with urllib.request.urlopen(req) as response:
                self.assertEqual(response.status, 200)
                self.assertIn("rss_mb", json.load(response))
        finally:
            server.SECRET = saved

        gate = PriorityGate()
        self.assertEqual(gate.stats(), {"in_flight": 0, "waiting_high": 0, "waiting_normal": 0})
        with gate.turn(high=True):
            self.assertEqual(gate.stats(), {"in_flight": 1, "waiting_high": 0, "waiting_normal": 0})

    def test_request_id_echoes_valid_ids_and_drops_invalid_ones(self):
        with mock.patch.object(server, "embed", return_value=[[0.0, 1.0]]), mock.patch.object(server, "log") as log_mock:
            valid = urllib.request.Request(
                self.base + "/embed",
                data=b'{"texts":["private draft line"]}',
                headers={"Content-Type": "application/json", "X-Request-Id": "trace-abc_123456"},
            )
            with urllib.request.urlopen(valid) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers.get("X-Request-Id"), "trace-abc_123456")

            logged = " ".join(str(call) for call in log_mock.call_args_list)
            self.assertIn("req_id=trace-abc_123456", logged)
            self.assertNotIn("private draft line", logged)

            invalid = urllib.request.Request(
                self.base + "/embed",
                data=b'{"texts":["a"]}',
                headers={"Content-Type": "application/json", "X-Request-Id": "bad id!"},
            )
            with urllib.request.urlopen(invalid) as response:
                self.assertEqual(response.status, 200)
                self.assertIsNone(response.headers.get("X-Request-Id"))

    def test_bad_requests_and_secret_check(self):
        for body in [{"texts": []}, {"texts": "one"}, {"texts": [1]}, {"words": ["a"]}, {"texts": ["a"] * 33}, b"not json"]:
            status, answer = self.post(body)
            self.assertEqual(status, 400, body)
            self.assertIn("error", answer)

        saved = server.SECRET
        server.SECRET = "a-secret-of-sixteen-plus"
        try:
            self.assertEqual(self.post({"texts": ["a"]})[0], 401)
            self.assertEqual(self.post({"texts": ["a"]}, {"X-Embedder-Secret": "wrong"})[0], 401)
            with mock.patch.object(server, "embed", return_value=[[0.0, 1.0]]):
                self.assertEqual(self.post({"texts": ["a"]}, {"X-Embedder-Secret": "a-secret-of-sixteen-plus"})[0], 200)
        finally:
            server.SECRET = saved

    def test_oversized_body_returns_413(self):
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

    def test_search_request_jumps_ahead_of_queued_background_requests_over_http(self):
        order = []
        holder_inside = threading.Event()
        release_holder = threading.Event()

        def fake_embed(texts, *, high=False):
            with server.encode_gate.turn(high=high):
                label = texts[0]
                order.append(label)
                if label == "holder":
                    holder_inside.set()
                    release_holder.wait(timeout=5)
                return [[1.0]]

        with mock.patch.object(server, "embed", side_effect=fake_embed):
            threads = []

            def send(label, headers=None):
                status, _ = self.post({"texts": [label]}, headers=headers)
                self.assertEqual(status, 200)

            t_holder = threading.Thread(target=send, args=("holder",))
            t_holder.start()
            self.assertTrue(holder_inside.wait(timeout=5))

            for label, headers in [("bg-1", None), ("bg-2", None), ("search-1", {"X-Embedder-Priority": "high"})]:
                t = threading.Thread(target=send, args=(label, headers))
                t.start()
                threads.append(t)
                time.sleep(0.03)

            release_holder.set()
            t_holder.join(timeout=5)
            for t in threads:
                t.join(timeout=5)

        self.assertEqual(order, ["holder", "search-1", "bg-1", "bg-2"])

    def test_search_interleaves_and_background_returns_ordered_weighted_vectors(self):
        gate = PriorityGate()
        entered = threading.Event()
        release = threading.Event()
        search_waiting = threading.Event()
        order = []
        vectors = {label: np.eye(4, dtype=np.float32)[i] for i, label in enumerate(["one", "two", "tail", "search"])}
        active = threading.Lock()
        wait = gate._cond.wait

        def observed_wait(*args, **kwargs):
            search_waiting.set()
            return wait(*args, **kwargs)

        def encode(parts, *, normalize_embeddings):
            self.assertTrue(normalize_embeddings)
            self.assertTrue(active.acquire(blocking=False))
            try:
                self.assertEqual(len(parts), 1)
                label = parts[0]
                order.append(label)
                if label == "one":
                    entered.set()
                    self.assertTrue(release.wait(3))
                return np.asarray([vectors[label]])
            finally:
                active.release()

        def split(text, _):
            return (["one", "two"], [500, 17]) if text == "long" else ([text], [1])

        model = mock.Mock(encode=mock.Mock(side_effect=encode))
        with mock.patch.multiple(server, model=model, encode_gate=gate, split_parts=split):
            with mock.patch.object(gate._cond, "wait", side_effect=observed_wait), ThreadPoolExecutor(2) as pool:
                background = pool.submit(self.post, {"texts": ["long", "tail"]})
                try:
                    self.assertTrue(entered.wait(2))
                    search = pool.submit(self.post, {"texts": ["search"]}, {"X-Embedder-Priority": "high"})
                    self.assertTrue(search_waiting.wait(2))
                finally:
                    release.set()
                self.assertEqual(search.result(5)[0], 200)
                status, body = background.result(5)

        self.assertEqual(order, ["one", "search", "two", "tail"])
        self.assertEqual(status, 200)
        np.testing.assert_allclose(body["vectors"][0], join_vectors([vectors["one"], vectors["two"]], [500, 17]))
        np.testing.assert_allclose(body["vectors"][1], vectors["tail"])

    def test_mid_note_failure_does_not_return_a_partial_vector(self):
        vector = np.array([1.0, 0.0])
        model = mock.Mock()
        model.encode.side_effect = [np.array([vector]), RuntimeError("encode failed"), np.array([vector])]
        with mock.patch.multiple(server, model=model, encode_gate=PriorityGate(),
                                 split_parts=lambda text, _: (["one", "two"], [500, 17]) if text == "long" else ([text], [1])):
            with self.assertRaisesRegex(RuntimeError, "encode failed"):
                server.embed(["long"])
            self.assertEqual(server.embed(["retry"]), [vector.tolist()])

    def test_disconnect_during_worker_saturation_does_not_block_later_requests(self):
        gate = PriorityGate()
        holder_entered = threading.Event()
        saturated = threading.Event()
        release = threading.Event()
        arrivals = 0
        arrivals_lock = threading.Lock()
        original_app = server.app

        def app(environ, start_response):
            nonlocal arrivals
            with arrivals_lock:
                arrivals += 1
                if arrivals == 8:
                    saturated.set()
            return original_app(environ, start_response)

        def encode(parts, **_):
            if parts == ["holder"]:
                holder_entered.set()
                self.assertTrue(release.wait(5))
            return np.array([[1.0, 0.0]])

        model = mock.Mock(encode=mock.Mock(side_effect=encode))
        httpd = create_server(app, host="127.0.0.1", port=0, threads=8, ident=None)
        serving = threading.Thread(target=httpd.run, daemon=True)
        serving.start()
        url = f"http://127.0.0.1:{httpd.effective_port}/embed"

        def request(high=False):
            headers = {"X-Embedder-Priority": "high"} if high else {}
            req = urllib.request.Request(url, data=b'{"texts":["search"]}', headers=headers)
            with urllib.request.urlopen(req, timeout=5) as response:
                return response.status

        conn = http.client.HTTPConnection("127.0.0.1", httpd.effective_port, timeout=0.1)
        try:
            with mock.patch.multiple(server, model=model, encode_gate=gate,
                                     split_parts=lambda text, _: ([text], [1])), ThreadPoolExecutor(8) as pool:
                try:
                    conn.request("POST", "/embed", body='{"texts":["holder"]}')
                    self.assertTrue(holder_entered.wait(2))
                    waiting = [pool.submit(request) for _ in range(7)]
                    self.assertTrue(saturated.wait(2))
                    search = pool.submit(request, True)
                    with self.assertRaises(TimeoutError):
                        conn.getresponse()
                    conn.close()
                finally:
                    release.set()
                self.assertEqual(search.result(5), 200)
                self.assertEqual([future.result(5) for future in waiting], [200] * 7)
                self.assertEqual(request(True), 200)
        finally:
            conn.close()
            httpd.task_dispatcher.shutdown()
            httpd.trigger.pull_trigger(lambda: httpd.asyncore.close_all(map=httpd._map))
            serving.join(3)


class UiHelperTests(unittest.TestCase):
    def test_format_duration(self):
        from ui import format_duration
        self.assertEqual(format_duration(0.84), "0.8s")
        self.assertEqual(format_duration(59.4), "59.4s")
        self.assertEqual(format_duration(140.1), "2m 20s")

    def test_rich_download_bar_adapter(self):
        import io
        from rich.console import Console
        from rich.progress import Progress
        from ui import make_download_tqdm

        progress = Progress(console=Console(file=io.StringIO()), transient=True)
        Bar = make_download_tqdm(progress)
        with progress:
            with Bar(desc="model.safetensors", total=0, unit="B", unit_scale=True) as bar:
                bar.total = 100
                bar.update(40)
                bar.set_postfix_str("10 MB/s", refresh=False)
                self.assertIn("rate", bar.format_dict)
                bar.update(60)
                self.assertEqual(bar.n, 100)
            items = list(Bar([1, 2, 3], desc="Fetching 3 files", total=3))
            self.assertEqual(items, [1, 2, 3])


if __name__ == "__main__":
    unittest.main()
