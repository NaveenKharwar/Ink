"""Priority gate for model encoding: search requests run ahead of the background queue."""
from collections import deque
from contextlib import contextmanager
import threading


class PriorityGate:
    """Serialises model access so one encode runs at a time.

    High-priority callers (live search) run ahead of waiting background callers.
    Within each priority level, callers run in arrival order.
    """

    def __init__(self):
        self._cond = threading.Condition()
        self._busy = False
        self._high = deque()
        self._normal = deque()

    @contextmanager
    def turn(self, high: bool = False):
        token = object()
        with self._cond:
            if not self._busy and not self._high and not self._normal:
                self._busy = True
            else:
                waiters = self._high if high else self._normal
                waiters.append(token)
                while True:
                    next_waiters = self._high if self._high else self._normal
                    if not self._busy and next_waiters and next_waiters[0] is token:
                        next_waiters.popleft()
                        self._busy = True
                        break
                    self._cond.wait()
        try:
            yield
        finally:
            with self._cond:
                self._busy = False
                self._cond.notify_all()
