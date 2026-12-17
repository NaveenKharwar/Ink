# Run Ink yourself

This guide sets up Ink on your own computer, from a fresh clone to signing in and writing. To run Ink in containers with one command, see [docker.md](./docker.md).

## What you need

- Node 20 or newer, and pnpm (`corepack enable` gives you the version the repository names)
- Docker (or a compatible container runtime) and the [Supabase CLI](https://supabase.com/docs/guides/local-development) for local Supabase
- Python 3.11, only for the embedder (optional, see step 6)

## 1. Get the code

```bash
git clone https://github.com/NaveenKharwar/Ink.git
cd Ink
pnpm install
```

## 2. Start local Supabase

Ink keeps test accounts, writing and pictures in local Supabase by default. Sign-in messages land in Mailpit. In the repository folder, initialize Supabase if `supabase/config.toml` is absent:

```bash
supabase init
```

Ink signs writers in with a code, and Supabase's own emails carry only a link, so point the local emails at Ink's. Add this to `supabase/config.toml` (the paths start from the repository folder), and in its `[auth]` section add `"http://localhost:5173/set-password"` to `additional_redirect_urls`:

```toml
[auth.email.template.magic_link]
subject = "Your Ink sign-in code"
content_path = "./docs/email-templates/sign-in-code.html"

[auth.email.template.confirmation]
subject = "Welcome to Ink, here is your code"
content_path = "./docs/email-templates/confirm-signup.html"

[auth.email.template.recovery]
subject = "Set your Ink password"
content_path = "./docs/email-templates/reset-password.html"
```

Set `minimum_password_length = 8` in the existing `[auth]` section. Set `enable_confirmations = true`, `otp_length = 6`, `otp_expiry = 600`, `max_frequency = "60s"` and `secure_password_change = true` in the existing `[auth.email]` section.

Then start it:

```bash
supabase start
supabase status -o env
```

The status command shows the local endpoints. Keep its output private because it includes local keys. After a change to `config.toml`, run `supabase stop` and `supabase start`.

## 3. Configure optional services

Local development gets Supabase and Postgres settings directly from the local CLI. It does not need Supabase credentials in `.env`. Use `.env.example` as a reference for optional settings such as the embedder. The web app receives only the Supabase URL and publishable key.

## 4. Set up the local database

```bash
pnpm db:migrate:local
```

This command uses the database reported by local Supabase. It applies pending migrations from `apps/api/db/migrations` and records each one. Run it after pulling changes that add migrations. A database with Ink tables and no migration history is left alone.

## 5. Set up sign-in

Writers use an emailed six-digit code, a password or Google. The first session opens the Notebook unless the account predates rollout or owns writing or pictures.

With the app, database, and Supabase on loopback, Ink sends sign-in codes, password links, account-deletion emails, and feedback to the same Mailpit inbox as direct Supabase mail at `http://127.0.0.1:54324`. Open the inbox and request the email again after Mailpit starts if delivery fails.

**Google sign-in locally (optional).** Local Supabase disables external OAuth providers by default. To test Google sign-in locally, create a separate development OAuth 2.0 Web Client in Google Cloud Console with `http://127.0.0.1:54321/auth/v1/callback` as the authorized redirect URI, enable `[auth.external.google]` in `supabase/config.toml` using `env(...)` secret substitution, add `http://localhost:5173` and `http://127.0.0.1:5173` to `additional_redirect_urls`, export the two variables in your shell, and restart local Supabase. Keep local and production OAuth clients separate.

## 6. Start the embedder (optional)

The embedder turns each piece into a meaning vector, so Echoes and search find writing that is close in meaning even when the words are different. Without it, Ink matches by shared words.

```bash
cd apps/embedder
python3.11 -m venv .venv
.venv/bin/pip install --require-hashes -r requirements.txt
.venv/bin/python server.py
```

The first start downloads the model, about 2 GB. Then set `EMBEDDER_URL=http://127.0.0.1:8001` in `.env`. More in the [embedder README](../apps/embedder/README.md).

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
DATABASE_URL="<the local DB_URL>?sslmode=disable" pnpm --filter @ink/api test:db
```

Never point them at a database with real writing in it.

### Onboarding and local checks

The production API requires one fixed `ONBOARDING_ROLLOUT_AT` value across releases. Local development can leave it unset. Only development with a loopback database or the paired local Docker host gateway can use plaintext Postgres. Remote connections and production require a trusted CA and certificate verification. Leave host and TLS overrides out of the URL. Use the returned local URL directly for the database tests.

The full browser journey uses a local Supabase, a throwaway returning writer, and the local service key in the test process. The test runner creates temporary accounts. Keep the service key out of client configuration. Local development code delivery also requires loopback app, database and authentication URLs and a direct loopback socket. Production builds use the configured provider.
