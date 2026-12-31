# Run Ink with Docker

Docker runs Ink in three containers from one command: the web app, the API and the embedder. The database is a Supabase project. For changing the code, the steps in [development.md](./development.md) are quicker: the pages reload as you edit.

## What you need

- Docker (Docker Desktop, OrbStack, Podman or colima)
- A [Supabase](https://supabase.com) project (the free plan works)
- About 5 GB of disk: the images and the embedder's model

## 1. Get the code

```bash
git clone https://github.com/NaveenKharwar/Ink.git
cd Ink
cp .env.example .env
```

## 2. Fill in `.env`

Use the values from your Supabase project.

- `SUPABASE_URL` is the project URL.
- `SUPABASE_ANON_KEY` is the publishable key. `SUPABASE_SERVICE_ROLE_KEY` is a secret key for the API. Both are in **Settings → API Keys**.
- `DATABASE_URL` is the session pooler connection string from **Connect**, with your database password filled in.
- `DATABASE_SSL_CA_PEM`: the database certificate (Database settings → SSL Configuration → Download certificate), as PEM text or in base64. Make the base64 form with `base64 < prod-ca-2021.crt | tr -d '\n'` (macOS: `base64 -i prod-ca-2021.crt`).
- `EMBEDDER_SECRET`: any 16 or more random characters, for example from `openssl rand -hex 24`
- `APP_URL`: the address Ink opens at, `http://localhost:8080` on your own computer
- `ONBOARDING_ROLLOUT_AT` is the UTC instant when the first release with onboarding takes traffic, in ISO 8601 format. Production requires this fixed value in the API environment file. Reuse it for every restart, upgrade and rollback. The migration marks pre-existing accounts as legacy. The timestamp covers the gap between migration and cutover.
- `INK_VERSION`: the exact release to run, such as `0.1.0`

`compose.yaml` sets `EMBEDDER_URL` and `EMBEDDER_PRIVATE_HOSTS` itself.

## 3. Pull the release and set up your database

These commands apply to your Supabase project managed by Ink's repository migrator. Ink's live hosted Supabase database follows the procedure in [releasing.md](./releasing.md#live-coolify-deployment) and does not run the repository migrator.

```bash
docker compose pull
docker compose run --rm api node dist/scripts/migrate.js
```

The second command applies the database migrations and records each one; run it after a version change when the release notes require migrations. The migrator stops if the database has Ink tables without migration records.

## 4. Set up sign-in

Follow [auth-setup.md](./auth-setup.md), with `http://localhost:8080/set-password` (or your own address) as the redirect address. Add your address with `/**` at the end (for example `http://localhost:8080/**`) to the Supabase redirect list too, for Google sign-in, and set the Site URL to the address Ink lives at.

## 5. Start Ink

```bash
docker compose up -d
```

Open `http://localhost:8080` and sign in with your email. On the first start the embedder downloads its model (about 1.5 GB) into the `models` volume; until it is ready, Ink matches by shared words.

```bash
docker compose logs -f
docker compose down
```

## The containers

| Container | What it does | Reachable from outside |
| --- | --- | --- |
| `web` | Caddy serves the built web app and passes `/api` to the API, so both share one address | Port 8080 (`INK_PORT`) |
| `api` | The API and its background queue | No |
| `embedder` | Turns each piece into meaning vectors (EmbeddingGemma 2, on the CPU) | No |

Each container has a health check (`docker compose ps` shows it): the API answers `/health`, the embedder answers `/health` once its model is loaded (up to 10 minutes on the first start), and Caddy answers on its admin port.

The web container reads the two public Supabase values when it starts. The same published web image therefore works with every Supabase project.

## Update or roll back

Set `INK_VERSION` to the exact target version, read the release notes, then run:

```bash
docker compose pull
docker compose up -d
```

For your Supabase project managed by Ink's repository migrator, run `docker compose run --rm api node dist/scripts/migrate.js` before `docker compose up -d` when the release notes require migrations. Release notes state whether a migration or manual action affects rollback.

For EmbeddingGemma 2 (migrations `0024`–`0026`), the API automatically queues existing eligible pieces into `piece_semantic_passages` in the background (up to 50 pieces per 15-minute sweep, after each piece has been quiet for 30 seconds) once the embedder container reports healthy. No separate backfill command is required.

## On a server

Point a domain name at the server, set `SITE_ADDRESS` to that name in `.env`, and in `compose.yaml` publish ports 80 and 443 for `web` in place of 8080. Caddy then gets an HTTPS certificate on its own. Set `APP_URL` to `https://` and that name, and add `https://<that name>/set-password` to the Supabase redirect list.

The embedder needs about 1.5–2 GB of memory (weights are ~1.5 GB on disk); the API and the web app need little.
