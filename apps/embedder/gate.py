"""Priority gate for model encoding: search requests run ahead of the background queue."""
from collections import deque
from contextlib import contextmanager
import threading


class PriorityGate:
    """Serialises model access so one encode runs at a time.

    Serve at most two high-priority callers while normal work waits.
    Within each priority level, callers run in arrival order.
    """

    def __init__(self):
        self._cond = threading.Condition()
        self._busy = False
        self._high = deque()
        self._normal = deque()
        self._high_turns = 0

    @contextmanager
    def turn(self, high: bool = False):
        token = object()
        with self._cond:
            waiters = self._high if high else self._normal
            waiters.append(token)
            try:
                while True:
                    prefer_high = self._high and (not self._normal or self._high_turns < 2)
                    next_waiters = self._high if prefer_high else self._normal
                    if not self._busy and next_waiters[0] is token:
                        break
                    self._cond.wait()
            except BaseException:
                waiters.remove(token)
                if not self._normal:
                    self._high_turns = 0
                self._cond.notify_all()
                raise
            waiters.popleft()
            self._high_turns = self._high_turns + 1 if high and self._normal else 0
            self._busy = True
        try:
            yield
        finally:
            with self._cond:
                self._busy = False
                self._cond.notify_all()

    def stats(self) -> dict[str, int]:
        """Current concurrency snapshot (counts only, never writer content)."""
        with self._cond:
            return {
                "in_flight": 1 if self._busy else 0,
                "waiting_high": len(self._high),
                "waiting_normal": len(self._normal),
            }
