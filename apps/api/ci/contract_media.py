from collections import deque
from collections.abc import Mapping
import os
from pathlib import Path
from typing import Any

import schemathesis
from hypothesis import strategies as st

fixture = Path(__file__).resolve().parents[1] / "bruno" / "6 Privacy" / "sample.pdf"
schemathesis.openapi.media_type("application/pdf", st.just(fixture.read_bytes()))

DELETION_CHECK_OP = "POST /api/account/deletion/check"
DELETION_CONFIRM_OP = "POST /api/account/deletion"
PIECE_SYNC_OP = "POST /api/pieces/{id}/sync"
EMPTY_STATE_VECTOR = "AA=="


class PositiveFixtureInjector:
    """Injects positive-only runtime fixtures without altering negative or unrelated requests."""

    def __init__(self, env: Mapping[str, str] | None = None) -> None:
        self._env = env
        self._confirm_pool: deque[str] | None = None
        self._confirm_initial = 0
        self._confirm_consumed = 0

    def _source_env(self) -> Mapping[str, str]:
        return os.environ if self._env is None else self._env

    def reset(self, env: Mapping[str, str] | None = None) -> None:
        self._env = env
        self._confirm_pool = None
        self._confirm_initial = 0
        self._confirm_consumed = 0

    def _require_env(self, name: str, operation: str) -> str:
        value = self._source_env().get(name, "").strip()
        if not value:
            raise RuntimeError(f"Missing {name} fixture configuration for positive {operation} requests")
        return value

    def _next_confirm_token(self) -> str:
        if self._confirm_pool is None:
            raw = self._source_env().get("CONTRACT_CONFIRM_TOKENS", "")
            tokens = [token.strip() for token in raw.split(",") if token.strip()]
            if not tokens:
                raise RuntimeError(
                    f"Missing CONTRACT_CONFIRM_TOKENS fixture configuration for positive {DELETION_CONFIRM_OP} requests"
                )
            self._confirm_pool = deque(tokens)
            self._confirm_initial = len(tokens)
            self._confirm_consumed = 0
        if not self._confirm_pool:
            raise RuntimeError(
                f"Exhausted CONTRACT_CONFIRM_TOKENS pool for {DELETION_CONFIRM_OP} "
                f"({self._confirm_consumed}/{self._confirm_initial} consumed); "
                "increase CONTRACT_MAX_EXAMPLES or pool size to cover the configured generation budget"
            )
        self._confirm_consumed += 1
        return self._confirm_pool.popleft()

    def apply(self, context: Any, case: Any) -> None:
        meta = getattr(case, "meta", None)
        operation = getattr(context, "operation", None)
        if (
            meta is None
            or operation is None
            or meta.generation.mode != schemathesis.GenerationMode.POSITIVE
            or str(case.method).upper() != str(operation.method).upper()
            or not isinstance(case.body, dict)
        ):
            return

        label = operation.label
        if label == DELETION_CHECK_OP:
            if "token" not in case.body:
                return
            token = self._require_env("CONTRACT_CHECK_TOKEN", DELETION_CHECK_OP)
            case.body = {**case.body, "token": token}
        elif label == DELETION_CONFIRM_OP:
            if "token" not in case.body:
                return
            token = self._next_confirm_token()
            case.body = {**case.body, "token": token}
        elif label == PIECE_SYNC_OP:
            if "stateVector" not in case.body:
                return
            body = {**case.body, "stateVector": EMPTY_STATE_VECTOR}
            if "update" in body:
                body["update"] = self._require_env("CONTRACT_SYNC_UPDATE", PIECE_SYNC_OP)
            case.body = body


_injector = PositiveFixtureInjector()


@schemathesis.hook
def before_call(context: Any, case: Any, kwargs: dict[str, Any]) -> None:
    _injector.apply(context, case)
