# Run Ink yourself

This guide sets up Ink on your own computer, from a fresh clone to signing in and writing. To run Ink in containers with one command, see [docker.md](./docker.md).

## What you need

- Node 20.19 or later in the Node 20 series, or Node 22.12 or later. Use the pnpm version listed in [package.json](../package.json).
- Docker (or a compatible container runtime) and the [Supabase CLI](https://supabase.com/docs/guides/local-development) for local Supabase
- Python 3.11, only for the embedder (optional, see step 6)

## 1. Get the code

```bash
git clone https://github.com/NaveenKharwar/Ink.git
cd Ink
pnpm install
```

## 2. Start local Supabase

Ink keeps development accounts, writing, and pictures in local Supabase. If the repository has neither `supabase/config.toml` nor `supabase/config.jsonc`, initialize Supabase:

```bash
supabase init
```

Start the running services from the repository root:

```bash
supabase start
```

Use `supabase status -o env` to check the local endpoints. Its output includes local keys. After editing the Supabase config, restart local Supabase with `supabase stop` followed by `supabase start`.

## 3. Configure optional services

Local development gets Supabase and Postgres settings directly from the local CLI. It does not need Supabase credentials in `.env`. Use `.env.example` as a reference for optional settings such as the embedder. The web app receives the Supabase URL and publishable key. Study Space is available in Notes without an enable switch.

The web app does not collect or send palm-rejection counts. The API intake is available in fully local development or when `PALM_EXPERIMENT_COUNTS_ENABLED=true` is set on the API. Keep that setting disabled for hosted deployments. The API keeps daily totals for 90 days and runs cleanup even when collection is disabled.

An operator can inspect `day`, `device_family`, `browser_family`, `filter_version`, `sessions`, `contacts`, `completed`, `cancelled`, and `undo` in `public.palm_experiment_breakdown_daily`. Totals without categories live in `public.palm_experiment_daily`. Both tables contain combined daily totals, not individual sessions or writer identities. Undo and cancellation counts do not say whether a contact is a palm or whether a writer is satisfied. The unauthenticated intake cannot prove a session is unique or prevent fabricated counts.

### Study Space

Notes supports PDF attachments and rough sheets without an environment flag. Apply migrations `0019` and `0020` for private document storage and tables.

The PDF reader opens in Read mode. Its single-row toolbar contains Read, Pen, Highlighter, colour and size, Undo, and Page and zoom. The colour-and-size button keeps its place and stays disabled in Read. Each drawing tool keeps its own colour and size. Page and zoom opens the zoom buttons and, for documents with multiple pages, page navigation. Escape closes an open settings panel first, returns a drawing tool to Read next, and closes the reader from Read.

In Read, a finger scrolls the magnified page and text remains selectable. Pen and Highlighter accept finger or stylus input. The reader has no custom palm rejection or Finger/Stylus chooser; a resting palm can make a mark while drawing. PDF pinch-to-zoom is not enabled. Use the zoom buttons, then Read to move around the page. Rough sheets use Excalidraw's own controls.

Opening a PDF stays in the URL so reloading restores the reader. Reloading starts in Read and preserves saved marks.

## 4. Set up the local database

```bash
pnpm db:migrate:local
```

This command uses the database reported by local Supabase. It applies pending migrations from `apps/api/db/migrations` and records each one. Run it after pulling changes that add migrations. The command stops if the database already has Ink tables without migration records.

## 5. Set up sign-in

With the app and Supabase on the same computer, the development API delivers six-digit sign-in codes, password links, account-deletion emails, and feedback to [Mailpit](http://127.0.0.1:54324). Enter a test email in Ink, open Mailpit, and enter the code in Ink. If the message is missing, check that Mailpit is running and request another code.

If you test email delivery directly through Supabase Auth, configure [its email templates](https://supabase.com/docs/guides/local-development/customizing-email-templates) using the files in [docs/email-templates](./email-templates/). Add the local app URL and its `/set-password` page to the allowed redirects when testing recovery links.

**Google sign-in locally (optional).** Local Supabase disables external OAuth providers by default. To test Google sign-in locally, create a separate development OAuth 2.0 Web Client in Google Cloud Console with `http://127.0.0.1:54321/auth/v1/callback` as the authorized redirect URI, enable `[auth.external.google]` in the Supabase project config using `env(...)` secret substitution, add `http://localhost:5173` and `http://127.0.0.1:5173` to `additional_redirect_urls`, export the two variables in your shell, and restart local Supabase. Keep local and production OAuth clients separate.

## 6. Start the embedder (optional)

The embedder turns each piece into a meaning vector, so Echoes and search find writing that is close in meaning even when the words are different. Without it, Ink matches by shared words.

```bash
cd apps/embedder
python3.11 -m venv .venv
.venv/bin/pip install --require-hashes -r requirements.txt
.venv/bin/python gemma_service.py
```

The first start downloads the model, about 1.5 GB. Then set `EMBEDDER_URL=http://127.0.0.1:8001` and `EMBEDDER_SECRET` (16+ characters) in `.env`. More in the [embedder README](../apps/embedder/README.md).

## 7. Start Ink

From the repository root:

```bash
pnpm dev
```

Open `http://localhost:5173` and get the sign-in code from [Mailpit](http://127.0.0.1:54324). The API serves interactive docs at `http://localhost:3001/docs`. To run one service, use `pnpm --filter @ink/api dev` or `pnpm --filter @ink/web dev`. Both use the same local Supabase settings. If local Supabase is unavailable, the commands stop with setup instructions.

To test on a phone, the browser must be able to reach Supabase as well as the web server. A phone’s loopback address points to the phone itself.

### Use a separate hosted test project

For testing that requires hosted Supabase, configure a dedicated test project in `.env`. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `DATABASE_SSL_CA` (or `DATABASE_SSL_CA_PEM`). Use the project’s session pooler or direct connection and follow [auth-setup.md](./auth-setup.md) for redirect URLs and email templates. Run `pnpm --filter @ink/api dev:configured` and `pnpm --filter @ink/web dev:configured` in separate terminals. Sign-in messages follow that project’s mail configuration.

## Checks

```bash
pnpm typecheck
pnpm test
```

The database tests create and delete writers, so they need a database that only lives for the test run, such as a local Supabase with the migrations applied. They read `DATABASE_URL` from the shell, not from `.env`:

```bash
DATABASE_URL="<DB_URL from local Supabase status>" pnpm --filter @ink/api test:db
```

Never point them at a database with real writing in it.

### Onboarding and local checks

The production API requires one fixed `ONBOARDING_ROLLOUT_AT` value across releases. Local development can leave it unset. Only development with a loopback database or the paired local Docker host gateway can use plaintext Postgres. Remote connections and production require a trusted CA and certificate verification. Leave host and TLS overrides out of the URL. Use the returned local URL directly for the database tests.

The full browser journey uses a local Supabase, a throwaway returning writer, and the local service key in the test process. The test runner creates temporary accounts. Keep the service key out of client configuration. Local development code delivery also requires loopback app, database and authentication URLs and a direct loopback socket. Production builds use the configured provider.

## Study Space PDFs

In the Study Space experiment, use the slash menu in a Note to add or choose a PDF. A saved attachment syncs with its position in the Note. Older references without a saved position open at the end until they move. Sizing, current page, reader marks and rough sheets are session state. Removing a PDF from a Note leaves the file in your PDF library. Saved PDFs attaches an existing PDF to the Note. Library → Files opens, uploads, and deletes PDFs alongside pictures. A deleted file is unavailable from any Note that references it.

Ink first applies lossless compression to PDF uploads on the device. If a PDF still exceeds 25 MiB, Ink can compress compatible embedded RGB images at JPEG quality 90 while retaining text and page structure. It keeps the original bytes when compression does not reduce the size or when the PDF is signed or encrypted. Source files can be up to 100 MiB. If the result exceeds 25 MiB, Ink rejects the upload and shows a notice. Split or compress PDF in the Files reader opens the browser tools for splitting and stronger compression. Split uses an inclusive page range. Compression renders pages as images and can reduce quality or remove interactive content. The writer previews the output before saving it as a separate file. Ink accepts prepared copies up to 25 MiB and reads source files up to 100 MiB in the preparation dialog.

Ink caches downloaded and uploaded PDF bytes in IndexedDB, up to 100 MiB per writer. Notes and Files share the cache, and the library metadata verifies cached PDF availability before use. Deleting a PDF clears its cached file and thumbnail. Signing out clears both caches for that writer.

The bearer-authenticated endpoints appear in local `/docs`:

| Request | Behavior |
| --- | --- |
| `GET /api/files/pdfs` | Lists the writer's saved PDFs and their total reserved bytes. |
| `PUT /api/files/pdfs/:id?name=filename.pdf` | Stores raw `application/pdf` bytes under a writer-scoped UUID. The same filename and bytes are safe to retry. |
| `GET /api/files/pdfs/:id/uses` | Lists the writer’s synced pieces that reference the PDF. |
| `GET /api/files/pdfs/:id` | Downloads an owned PDF with private, non-cacheable response headers. |
| `DELETE /api/files/pdfs/:id` | Removes an owned PDF from the library and schedules object removal. |

`GET /api/files` lists both libraries for the signed-in writer and keeps their byte totals separate. Picture operations use `/api/files/pictures`, including the existing `/:id/uses` subroute. The earlier `/api/pictures` and `/api/documents` paths remain aliases.

The private `documents` bucket and its 200 MiB per-account quota are separate from pictures. A reservation counts toward the quota until the file is stored or cleaned up. The cleanup worker retries object removal and retains recovery records for ambiguous uploads for one day. Account deletion uses the same writer lock as upload, cascades the document metadata, and leaves the object ledger for the cleanup worker. The next sweep removes published account files. Ambiguous uploads retain their recovery window. API requests for someone else's PDF return 404. The same UUID may identify separate files for different writers.

“Download all my writing” puts saved PDFs in the ZIP's `documents/` folder, including files that are absent from Notes. It reports any unavailable PDF files. The ZIP contains the files and Markdown, without Study Space layout or marks. An operator backup includes both Postgres metadata and the private `documents` bucket objects. Restore the database and bucket from the same recovery point.

## Diagnostics and logging

The API, web client, and embedder record operational diagnostics without storing writer text, titles, emails, piece UUIDs, tokens, or query strings.

Every API response includes an opaque `X-Request-Id` header, which the web client stores on `ApiError.requestId`. When meaning search calls the embedder, the API forwards `X-Request-Id`. The embedder echoes the header and logs `req_id` alongside request counts and duration.

Setting `LOG_FILE` writes structured JSON logs with size-based rotation (`LOG_MAX_BYTES` defaults to 10 MiB; `LOG_MAX_FILES` defaults to 5). The logger strips authorization headers, cookies, request bodies, emails, tokens, and UUIDs before writing.

Setting `METRICS_SECRET` (16 or more characters) mounts `GET /api/internal/metrics`. Callers must send the matching `X-Metrics-Secret` header, and responses carry `Cache-Control: no-store`. The JSON snapshot includes process uptime and memory, request and status totals, per-route-pattern p50/p95/max latencies, 5xx error codes, and pg-boss embedding queue depth. Setting `LOG_METRICS_INTERVAL_SECONDS` writes periodic numeric summaries to the API log.

Setting `ERROR_REPORT_DSN` to a Sentry-compatible or GlitchTip DSN sends scrubbed 5xx envelopes with the route pattern, HTTP status, error code, scrubbed message, request ID, and file/line stack frames. Reporting uses plain HTTP with no external SDK and ignores delivery failures so requests keep working.
