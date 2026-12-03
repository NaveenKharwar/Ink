# Release Ink

Ink uses Semantic Versioning with tags in the form `vMAJOR.MINOR.PATCH`. Releases start at `v0.1.0`. Public launch is `v1.0.0`.

## Choose the version

Release Please reads Conventional Commits on `main` and maintains one release pull request:

| Commit | Version |
| --- | --- |
| `fix: ...` | PATCH |
| `feat: ...` | MINOR |
| `feat!: ...`, `fix!: ...`, or a `BREAKING CHANGE:` footer | MAJOR |

PATCH releases contain safe drop-in fixes, security patches, dependency updates, documentation and CI changes. They add no required environment variables or breaking configuration.

MINOR releases contain backwards-compatible features, optional environment variables and additive database migrations.

MAJOR releases contain breaking operator changes, required manual steps, removed or renamed required configuration, embedding-model rebuilds and incompatible database migrations.

A `Release-As: 1.0.0` commit footer selects the public launch version. Published versions stay fixed.

## Repository token

The Release workflow reads the `RELEASE_PLEASE_TOKEN` repository secret. It contains a fine-grained personal access token limited to this repository with:

- Contents: read and write
- Issues: read and write
- Pull requests: read and write

Release Please uses this token so its release pull request receives the required CI checks.

## Prepare the release

Every pull request title uses Conventional Commit form and states the user-facing or operator-facing effect. Release Please collects those commits after they reach `main`.

On each push to `main`, Release Please creates or updates its release pull request. That pull request contains:

- The next version in `version.txt` and `.release-please-manifest.json`
- The generated section in `CHANGELOG.md`
- The complete release notes for review

The maintainer reviews the version, wording, migrations, environment variables, compatibility, manual actions and rollback limits. Required CI checks pass before the release pull request merges.

## Publish

Merging the release pull request changes `version.txt` on `main`. The same Release workflow then:

1. Reads the version and its generated changelog section.
2. Builds `linux/amd64` and `linux/arm64` candidate images for:
   - `ghcr.io/naveenkharwar/ink-web`
   - `ghcr.io/naveenkharwar/ink-api`
   - `ghcr.io/naveenkharwar/ink-embedder`
3. Verifies that all three candidates exist.
4. Promotes every candidate to three tags:
   - `0.1.0` is the exact release.
   - `0.1` follows the highest patch release in that minor series.
   - `latest` follows the most recently published release.
5. Creates the annotated `v0.1.0` tag on the reviewed commit.
6. Creates the GitHub Release from the generated changelog section.

A normal push to `main` updates the release pull request and publishes nothing. Candidate tags are not deployment versions. A failed candidate build promotes nothing and creates no tag or GitHub Release. A rerun for an earlier version cannot move rolling tags behind a published release.

Each GHCR package has Public visibility in GitHub package settings. Public visibility lets Docker hosts pull the images without credentials.

## Deploy

Read the release notes for migrations, required configuration and rollback limits. Production pins all three images to one exact `INK_VERSION`, such as `0.1.0`.

### Your Supabase project

For a Supabase project managed by Ink's repository migrator, set `INK_VERSION` in `.env` and pull the images:

```bash
docker compose pull
```

When the release notes require migrations, run:

```bash
docker compose run --rm api node dist/scripts/migrate.js
```

Start the containers:

```bash
docker compose up -d
```

The migrator applies only to a project set up with Ink's migration records. See [Docker setup](./docker.md).

### Live Coolify deployment

The live `app.withink.app` deployment reads `compose.yaml` from `main`. In Coolify, reload the Compose definition, set the resource's `INK_VERSION` environment variable to the exact release, and redeploy. Check the deployment log, confirm that `web`, `api` and `embedder` run the same image tag and report healthy, then check the public sign-in and writer flows.

The live hosted Supabase database does **not** run `docker compose run --rm api node dist/scripts/migrate.js` or `pnpm db:migrate`. Apply any required hosted migrations through the procedure specified in the release notes before switching the live images.

For a rollback, pin the previous exact version and redeploy. The release notes state any database compatibility limits; a rollback does not reverse migrations automatically.
