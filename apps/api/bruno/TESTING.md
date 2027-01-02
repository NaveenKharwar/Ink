# Trying the API with Bruno

The full API checks run this collection. Documentation and release metadata changes can qualify for a shorter check.

## What CI does

The `api-checks` job in `.github/workflows/ci.yml`:

1. Starts a local Supabase (database, sign-in and storage) with the Supabase CLI.
2. Runs `apps/api/ci/prepare.sh`: applies the migrations with `pnpm db:migrate` (twice, to prove a repeat changes nothing) and creates two confirmed writers with throwaway passwords.
3. Runs the database tests (`pnpm --filter @ink/api test:db`, `apps/api/src/db-tests`): the real repository code against this database, each test with its own throwaway writers. They check at the database level that one writer never reaches another's pieces, search results, Echoes, meaning search, pictures or sign-in sessions, that a deleted piece stays deleted, and that a vector can only be saved under its piece's writer.
4. Makes an expired token (`apps/api/ci/mint-expired-token.mjs`), starts a stand-in embedder (`apps/api/ci/fake-embedder.ts`: same words, same vector) and the real API from its Docker image.
5. Runs this whole collection with the Bruno CLI. A request fails the job when its `assert` or `tests` block fails.
6. Checks that meaning vectors were really made.
7. Creates a separate throwaway writer, pieces and pictures, then runs Schemathesis against the OpenAPI document at `/docs/json`. It tests generated requests and checks for server errors and responses that disagree with the document. Separate delete targets keep the pieces and pictures used by other requests available. The fixture controls check successful piece, picture and Echoes requests, and a valid deletion link for a separate disposable account.
8. Adds the Bruno, embedding, and contract results to the workflow run summary.

If a check fails, the job keeps the API log and the Bruno report as a download (artifact `api-check-logs`, 7 days).

The contract report is kept in the same artifact on failure. Schemathesis tests all documented operations with its own writer and does not replace the two-writer privacy checks. Deletion tokens are single-use, so generated account-deletion requests can return 404; a fixture control exercises a valid link separately. Generated cursors and Yjs data can be refused. The report lists coverage limits as warnings.

## What CI checks

The collection checks that attempts to read, change, delete, search, or list another writer’s pieces and pictures are refused or return only the signed-in writer’s data. It also checks invalid, expired, and signed-out tokens and uses populated lists for the privacy comparisons. The panel requests wait until both pieces have their meaning vectors (asked of the database directly), so the lists are ranked by meaning and not by the shared-words fallback.

Checked outside CI:

- How good the real embedder's answers are (floors, ranking, mixed scripts). CI uses a stand-in.
- The hosted Supabase: real token lifetimes and signing keys, connection pooling, storage settings. CI uses the local stack, and the API runs in development mode there.
- The embedder's own security checks (private address, shared secret, size cap).
The `browser-checks` job runs in parallel against its own local Supabase instance and covers the web container, its runtime configuration, and the main screens.

## New endpoints need a privacy request

Every new endpoint that reads or changes a writer's data gets its cross-writer request in the same pull request: in "5 Related" for the panel, or in "6 Privacy" for pieces and pictures. It must:

- use `{{secondToken}}` and expect a refusal (404) or an answer that holds none of the first writer's things;
- have an `assert` for the status and a `tests` block for the body;
- be able to fail. A check that says "this id is not in the answer" must first prove the id exists and the answer is not empty. The ids are collection variables, so in scripts read them with `bru.interpolate("{{pieceId}}")`. `bru.getVar("pieceId")` is empty and makes such a check pass for the wrong reason.

## Getting started

Follow the [development guide](../../../docs/development.md) to start local Supabase.

Open Bruno, choose **Open Collection**, and pick this folder.

To run the collection on your own computer, put a `.env` file in this folder (CI sets these itself, with throwaway writers). It holds your test accounts, so git ignores it; never commit it:

```ini
SUPABASE_URL=
SUPABASE_ANON_KEY=
TEST_EMAIL=
TEST_PASSWORD=
SECOND_EMAIL=
SECOND_PASSWORD=
EXPIRED_TOKEN=
```

`TEST_*` is your everyday test user. `SECOND_*` is a different, confirmed user. You only need them when you want to check that one writer can't see another writer's things. `EXPIRED_TOKEN` is an old token (copy one from an earlier sign-in and wait an hour), for the expired-token check.

Use accounts and publishable credentials from local Supabase in this file. Start local Supabase, apply the local migrations, and start the API from the repo root:

```bash
pnpm db:migrate:local
pnpm --filter @ink/api dev
```

Select **Local** in Bruno’s environment picker to set the API base URL.

## What's in the folder

- `collection.bru` holds the variables shared by every request (like which piece the requests work on), plus a short overview.
- `environments/Local.bru` holds the things that change depending on where the API runs, such as `baseUrl`.
- `.env` holds your secrets.
- The numbered folders hold the requests. Run them in number order, because later ones often use what the earlier ones created. CI runs them in that order too.

## Read the Docs tab

Every request has a **Docs** tab: what it does, which status to expect and what to look for in the answer. It is the truth for a single request, so this file doesn't repeat it.

## Tokens and writers

The sign-in requests save `token` (the first writer) and `secondToken` (the second); the "Privacy" requests use `secondToken`. A token lasts about an hour, so when everything answers 401, sign in again. If a sign-in fails, Bruno keeps the old value, so check its answer.

Things belong to whoever created them. When a request you expected to fail succeeds, check who owns the data before blaming the API:

```sql
select user_id from <table> where id = '<id>';
```

A variable that was never set is sent as plain text, which shows up as an odd 400 or 404.

## Adding a request

1. Right-click the folder it belongs in and choose **New Request**. Pick the method and use `{{baseUrl}}/api/...` as the URL.
2. Set Auth to Bearer with `{{token}}` (the first writer) or `{{secondToken}}` (the second), unless the endpoint is meant to be public.
3. Add a body if it needs one.
4. Add an `assert` for the status you expect (and a `tests` block for anything in the body that matters). CI fails the PR on these.
5. Write the Docs tab: what it does, which status you should get, and anything else worth checking.
6. Keep it with the others in its area. Only start a new numbered folder for a genuinely new area.
7. Keep secrets, real emails and real writing out of it. Use `{{process.env.NAME}}` and made-up sample text.

## What to run, and when

The full CI job runs the collection against local Supabase, including the second-writer and invalid-token checks. Run groups of requests locally to inspect individual responses. Use the real embedder locally to assess similarity thresholds and ranking. The CI stand-in matches shared words.

## Browser tests

The parallel `browser-checks` job starts the web app from its Docker image with the local Supabase runtime configuration and runs the Playwright tests in `apps/web/e2e` in Chromium (plus targeted WebKit checks). Caddy serves it on port 4173 and passes `/api` to the API. The tests sign in through the real screens as the second writer (email, then the password option). Every test fails on a Content-Security-Policy block or an uncaught page error. They cover the sign-in page and the colour scheme script under the policy, signing in, writing and deleting a piece, pictures and picture space, link cards, the page addresses, the piece dates and the style filter, one file per area in `apps/web/e2e`.

To run them on your own machine against a running preview and API: `pnpm --filter @ink/web e2e`. Without `E2E_EMAIL` and `E2E_PASSWORD` (a throwaway writer) only the signed-out tests run. On failure, CI keeps the Playwright report and traces in the `browser-check-logs` artifact.
