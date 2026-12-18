"""Checks PriorityGate ordering and mutual exclusion: pytest -v test_gate.py"""
import threading
import time
import unittest
from unittest.mock import patch

from gate import PriorityGate


class PriorityGateTests(unittest.TestCase):
    def test_high_priority_runs_ahead_of_waiting_normal_requests(self):
        gate = PriorityGate()
        order = []
        holder_inside = threading.Event()
        release_holder = threading.Event()

        def holder():
            with gate.turn(high=False):
                order.append("holder")
                holder_inside.set()
                release_holder.wait(timeout=5)

        def waiter(label, high):
            with gate.turn(high=high):
                order.append(label)

        t_holder = threading.Thread(target=holder)
        t_holder.start()
        self.assertTrue(holder_inside.wait(timeout=5))

        threads = []
        for label, high in [("bg-1", False), ("bg-2", False), ("search-1", True), ("bg-3", False), ("search-2", True)]:
            t = threading.Thread(target=waiter, args=(label, high))
            t.start()
            threads.append(t)
            # Let each waiter register in order before starting the next.
            time.sleep(0.02)

        release_holder.set()
        t_holder.join(timeout=5)
        for t in threads:
            t.join(timeout=5)

        self.assertEqual(order, ["holder", "search-1", "search-2", "bg-1", "bg-2", "bg-3"])

    def test_only_one_caller_runs_at_a_time(self):
        gate = PriorityGate()
        active = 0
        overlap = False
        lock = threading.Lock()

        def worker(high):
            nonlocal active, overlap
            with gate.turn(high=high):
                with lock:
                    active += 1
                    if active > 1:
                        overlap = True
                time.sleep(0.01)
                with lock:
                    active -= 1

        threads = [threading.Thread(target=worker, args=(i % 2 == 0,)) for i in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=5)

        self.assertFalse(overlap)

    def test_an_error_still_releases_the_gate(self):
        gate = PriorityGate()
        with self.assertRaises(RuntimeError):
            with gate.turn(high=True):
                raise RuntimeError("boom")

        ran = False
        with gate.turn(high=False):
            ran = True
        self.assertTrue(ran)

    def test_normal_callers_progress_while_high_queue_stays_nonempty(self):
        gate = PriorityGate()
        order = []
        ready = {}
        wait = gate._cond.wait
        threads = []

        def observed_wait(*args, **kwargs):
            ready[threading.current_thread().name].set()
            return wait(*args, **kwargs)

        def worker(label, high):
            with gate.turn(high=high):
                order.append(label)

        with patch.object(gate._cond, "wait", side_effect=observed_wait):
            with gate.turn():
                for label in ["normal-1", "normal-2", *(f"high-{i}" for i in range(6))]:
                    ready[label] = threading.Event()
                    thread = threading.Thread(target=worker, args=(label, label.startswith("high")), name=label, daemon=True)
                    thread.start()
                    threads.append(thread)
                    self.assertTrue(ready[label].wait(2))
            for thread in threads:
                thread.join(2)
                self.assertFalse(thread.is_alive())

        self.assertEqual(order, ["high-0", "high-1", "normal-1", "high-2", "high-3", "normal-2", "high-4", "high-5"])

    def test_interrupted_wait_removes_its_queue_entry(self):
        gate = PriorityGate()
        failures = []

        def interrupted():
            try:
                with gate.turn(high=True):
                    failures.append("unexpected grant")
            except InterruptedError:
                failures.append("interrupted")

        with gate.turn():
            with patch.object(gate._cond, "wait", side_effect=InterruptedError):
                thread = threading.Thread(target=interrupted, daemon=True)
                thread.start()
                thread.join(2)
                self.assertFalse(thread.is_alive())
        self.assertEqual(failures, ["interrupted"])
        self.assertFalse(gate._high)
        with gate.turn():
            self.assertTrue(gate._busy)


if __name__ == "__main__":
    unittest.main()
