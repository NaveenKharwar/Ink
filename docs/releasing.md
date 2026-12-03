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

After the first publication, each GHCR package has Public visibility in GitHub package settings. Public visibility lets Docker hosts pull the images without credentials.

## Deploy

Set `INK_VERSION` to the exact version in `.env`, pull the images, run the migrations when the release notes require them, and start the containers:

```bash
docker compose pull
docker compose run --rm api node dist/scripts/migrate.js
docker compose up -d
```

Ink's hosted Supabase database follows the hosted migration procedure in the release notes and does not run the repository migration command.

Production pins an exact version. A rollback sets `INK_VERSION` to an earlier exact version and repeats the deployment commands. Database migrations may limit rollback when a release documents an incompatible migration.
