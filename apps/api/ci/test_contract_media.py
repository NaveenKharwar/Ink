from types import SimpleNamespace
import unittest

import schemathesis

import contract_media


def make_context(label: str, method: str = "POST") -> SimpleNamespace:
    return SimpleNamespace(operation=SimpleNamespace(label=label, method=method))


def make_case(
    body,
    *,
    method: str = "POST",
    mode: schemathesis.GenerationMode | None = schemathesis.GenerationMode.POSITIVE,
) -> SimpleNamespace:
    meta = None if mode is None else SimpleNamespace(generation=SimpleNamespace(mode=mode))
    return SimpleNamespace(method=method, body=body, meta=meta)


class ContractMediaTests(unittest.TestCase):
    def test_pdf_fixture_starts_with_pdf_header(self) -> None:
        self.assertTrue(contract_media.fixture.read_bytes().startswith(b"%PDF-"))

    def test_positive_deletion_check_injects_token(self) -> None:
        injector = contract_media.PositiveFixtureInjector({"CONTRACT_CHECK_TOKEN": "check-token-value"})
        case = make_case({"token": "0" * 43})
        injector.apply(make_context(contract_media.DELETION_CHECK_OP), case)
        self.assertEqual(case.body, {"token": "check-token-value"})

    def test_positive_deletion_confirm_consumes_distinct_tokens_and_fails_sanitized_on_exhaustion(self) -> None:
        tokens = ["confirm-token-one", "confirm-token-two"]
        injector = contract_media.PositiveFixtureInjector({"CONTRACT_CONFIRM_TOKENS": ",".join(tokens)})
        ctx = make_context(contract_media.DELETION_CONFIRM_OP)

        first = make_case({"token": "0" * 43})
        second = make_case({"token": "1" * 43})
        injector.apply(ctx, first)
        injector.apply(ctx, second)
        self.assertEqual(first.body, {"token": "confirm-token-one"})
        self.assertEqual(second.body, {"token": "confirm-token-two"})

        third = make_case({"token": "2" * 43})
        with self.assertRaises(RuntimeError) as exc:
            injector.apply(ctx, third)
        message = str(exc.exception)
        self.assertIn("Exhausted CONTRACT_CONFIRM_TOKENS pool", message)
        self.assertIn("2/2 consumed", message)
        for secret in tokens:
            self.assertNotIn(secret, message)
        self.assertEqual(third.body, {"token": "2" * 43})

    def test_missing_fixture_configuration_fails_with_sanitized_error(self) -> None:
        injector = contract_media.PositiveFixtureInjector({})

        with self.assertRaises(RuntimeError) as check_err:
            injector.apply(make_context(contract_media.DELETION_CHECK_OP), make_case({"token": "0" * 43}))
        self.assertIn("CONTRACT_CHECK_TOKEN", str(check_err.exception))

        with self.assertRaises(RuntimeError) as confirm_err:
            injector.apply(make_context(contract_media.DELETION_CONFIRM_OP), make_case({"token": "0" * 43}))
        self.assertIn("CONTRACT_CONFIRM_TOKENS", str(confirm_err.exception))

        with self.assertRaises(RuntimeError) as sync_err:
            injector.apply(
                make_context(contract_media.PIECE_SYNC_OP),
                make_case({"stateVector": "bad", "update": "bad"}),
            )
        self.assertIn("CONTRACT_SYNC_UPDATE", str(sync_err.exception))

    def test_sync_preserves_fetch_only_and_write_variants(self) -> None:
        injector = contract_media.PositiveFixtureInjector({"CONTRACT_SYNC_UPDATE": "AQID"})
        ctx = make_context(contract_media.PIECE_SYNC_OP)

        fetch_only = make_case({"stateVector": "c="})
        injector.apply(ctx, fetch_only)
        self.assertEqual(fetch_only.body, {"stateVector": "AA=="})
        self.assertNotIn("update", fetch_only.body)

        write_case = make_case({"stateVector": "EaFJ0q==", "update": "0="})
        injector.apply(ctx, write_case)
        self.assertEqual(write_case.body, {"stateVector": "AA==", "update": "AQID"})

    def test_negative_and_malformed_cases_are_not_mutated_and_do_not_consume_tokens(self) -> None:
        injector = contract_media.PositiveFixtureInjector(
            {
                "CONTRACT_CHECK_TOKEN": "check-token",
                "CONTRACT_CONFIRM_TOKENS": "only-one-token",
                "CONTRACT_SYNC_UPDATE": "AQID",
            }
        )

        # Negative mode, missing metadata, missing required keys, and non-dict bodies must stay untouched.
        neg_cases = [
            (make_context(contract_media.DELETION_CONFIRM_OP), make_case({"token": "short"}, mode=schemathesis.GenerationMode.NEGATIVE)),
            (make_context(contract_media.DELETION_CONFIRM_OP), make_case({"token": "0" * 43}, mode=None)),
            (make_context(contract_media.DELETION_CONFIRM_OP), make_case({})),
            (make_context(contract_media.DELETION_CONFIRM_OP), make_case(b"raw-bytes")),
            (make_context(contract_media.DELETION_CONFIRM_OP), make_case(["not-an-object"])),
            (make_context(contract_media.DELETION_CHECK_OP), make_case({"token": "0" * 43}, mode=schemathesis.GenerationMode.NEGATIVE)),
            (make_context(contract_media.DELETION_CHECK_OP), make_case({})),
            (make_context(contract_media.PIECE_SYNC_OP), make_case({"stateVector": "bad", "update": "***"}, mode=schemathesis.GenerationMode.NEGATIVE)),
            (make_context(contract_media.PIECE_SYNC_OP), make_case({"update": ""})),
            (make_context(contract_media.PIECE_SYNC_OP), make_case("not-json-object")),
        ]
        for ctx, case in neg_cases:
            before = case.body.copy() if isinstance(case.body, (dict, list)) else case.body
            injector.apply(ctx, case)
            self.assertEqual(case.body, before)

        # The single confirmation token must still be available for the first positive POST call.
        positive = make_case({"token": "0" * 43})
        injector.apply(make_context(contract_media.DELETION_CONFIRM_OP), positive)
        self.assertEqual(positive.body, {"token": "only-one-token"})

    def test_unrelated_operations_and_mismatched_methods_are_not_mutated(self) -> None:
        injector = contract_media.PositiveFixtureInjector(
            {
                "CONTRACT_CHECK_TOKEN": "check-token",
                "CONTRACT_CONFIRM_TOKENS": "only-one-token",
                "CONTRACT_SYNC_UPDATE": "AQID",
            }
        )

        cases = [
            (make_context("POST /api/pieces/{id}/versions/{versionId}/restore"), make_case({"stateVector": "bad"})),
            (make_context("POST /api/feedback"), make_case({"token": "0" * 43})),
            (make_context("GET /api/export", method="GET"), make_case(None, method="GET")),
            (make_context(contract_media.DELETION_CONFIRM_OP, method="POST"), make_case({"token": "0" * 43}, method="GET")),
            (make_context(contract_media.DELETION_CHECK_OP, method="POST"), make_case({"token": "0" * 43}, method="PUT")),
            (make_context(contract_media.PIECE_SYNC_OP, method="POST"), make_case({"stateVector": "bad"}, method="PATCH")),
        ]
        for ctx, case in cases:
            before = case.body.copy() if isinstance(case.body, dict) else case.body
            injector.apply(ctx, case)
            self.assertEqual(case.body, before)

        # Mismatched methods must not consume from the confirmation token pool.
        positive = make_case({"token": "0" * 43})
        injector.apply(make_context(contract_media.DELETION_CONFIRM_OP), positive)
        self.assertEqual(positive.body, {"token": "only-one-token"})


if __name__ == "__main__":
    unittest.main()
