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

Before a code pull request opens, check its title, test results and release impact. The title determines whether Release Please selects a patch, minor or major version. The pull request describes migrations, required configuration, compatibility and rollback limits. Required CI checks pass before the maintainer merges it.

After a code pull request merges, inspect the Release workflow run on `main`, the open pull requests, `version.txt` and the latest GitHub Release. A successful workflow run can publish nothing: the `prepare` job only enables image publication when that push changes `version.txt`. The code merge does not itself change the live deployment.

On a push to `main` without a pending release blocker, Release Please creates or updates its release pull request. That pull request contains:

- The next version in `version.txt` and `.release-please-manifest.json`
- The generated section in `CHANGELOG.md`
- The complete release notes for review

Before merging a release pull request, run `pnpm release:notes` to draft writer-facing entries in `apps/web/public/release-notes.json` and polish them into plain language (CI checks that the manifest version has an entry there).

The maintainer reviews the version, wording, migrations, environment variables, compatibility, manual actions and rollback limits. Required CI checks pass before the release pull request merges. Release Please owns these generated files; a code pull request does not bump `version.txt` or edit the changelog by hand.

## Publish

Merging the release pull request changes `version.txt` on `main`. The same Release workflow then:

1. Reads the version and checks that its changelog section exists.
2. Builds `linux/amd64` and `linux/arm64` candidate images in parallel with full `CI` on `main` for:
   - `ghcr.io/naveenkharwar/ink-web`
   - `ghcr.io/naveenkharwar/ink-api`
   - `ghcr.io/naveenkharwar/ink-embedder`
3. Waits for and verifies that full `CI` (`preflight`, `build`, and all mandatory integration phases of `api-checks` and `browser-checks`) succeeds on the exact release commit, and that the `Embedder` workflow passes real-model tests on both `linux/amd64` and `linux/arm64` for the candidate's embedder build inputs on `main`.
4. Re-verifies `CI` and `Embedder` evidence, checks stable semver ordering, existing tag ownership, merged Release Please pull request origin, multi-architecture candidate manifests (`linux/amd64` and `linux/arm64`), and exact-version digest immutability, then promotes every candidate to three tags:
   - `0.1.0` is the exact release.
   - `0.1` follows the highest patch release in that minor series.
   - `latest` follows the most recently published release.
5. Re-verifies `CI` and `Embedder` evidence, extracts the release notes from the release commit, creates the annotated `v0.1.0` tag on the reviewed commit, and creates the GitHub Release.
6. Verifies the tag and published GitHub Release, then changes the merged release pull request's label from `autorelease: pending` to `autorelease: tagged`.

### Embedder test evidence and retention

The release gate computes a canonical SHA-256 fingerprint over `apps/embedder/**`, `.dockerignore`, and `.github/workflows/embedder.yml`, walks `main` first-parent history without path-history simplification, and requires a successful `Embedder` workflow run (`push` or `workflow_dispatch` on `main`) within the contiguous unchanged-input window. Both `embedder-tests (amd64)` on `ubuntu-24.04` and `embedder-tests (arm64)` on `ubuntu-24.04-arm` must succeed with verified GitHub-hosted runner labels and mandatory build and test steps.

`Embedder` runs native AMD64 and ARM64 containers built from the `test` stage of `apps/embedder/Dockerfile`, which shares the digest-pinned base image, hash-locked runtime dependencies, and source files with the `runtime` stage promoted by `Release`. These tests prove input-equivalent multi-architecture behavior rather than executing the promoted QEMU-built `runtime` manifest digest directly. Model weights download at runtime from Hugging Face at the pinned commit revision in `apps/embedder/gemma.py` (verified against `apps/embedder/gemma-checksums.json`), and CI API integration tests run against the stand-in embedder rather than the live model.

While embedder inputs stay unchanged, releases reuse valid historical `Embedder` runs on `main` without repeating model tests. GitHub retains workflow runs on public repositories for up to 90 days. If embedder inputs stay unchanged past the retention window, or if no passing `main` run exists for the current inputs, release verification fails closed. Trigger the `Embedder` workflow on `main` (`workflow_dispatch`) before merging new embedder changes, wait for both architectures to pass, and rerun failed jobs on `Release`. If a higher-numbered `Embedder` run in the unchanged window fails or is cancelled, recovery requires a fresh passing `workflow_dispatch` run on `main`; rerunning a lower-numbered run does not override a newer failed or cancelled run. Verification re-checks the selected run, `main` ref, and newest `main` runs immediately before authorizing, though GitHub Actions provides no atomic lock between verification completion and subsequent GHCR tag promotion.

A normal push to `main` updates the release pull request and publishes nothing. Candidate tags are not deployment versions. A failed candidate build promotes nothing and creates no tag or GitHub Release. A rerun for an earlier version cannot move rolling tags behind a published release.

Each GHCR package has Public visibility in GitHub package settings. Public visibility lets Docker hosts pull the images without credentials.

## Hotfix releases

For an urgent production fix, add the `hotfix` label to the pull request before merging to `main`. The pull request runs standard CI (`preflight`, `build`, `api-checks`, `browser-checks`, and `pr-title`). When the pull request merges, `.github/workflows/hotfix.yml` shares the release concurrency queue and:

1. Runs `scripts/hotfix-release.mjs` to increment the patch version in `version.txt`, `.release-please-manifest.json`, `apps/web/public/release-notes.json` (derived from the pull request title), and `CHANGELOG.md`, then validates the files with `scripts/release-notes.mjs --check` and `.github/release-notes.sh`.
2. Commits the release metadata to `main` with `[skip ci]`.
3. Builds and pushes `linux/amd64` and `linux/arm64` images for `ink-web`, `ink-api`, and `ink-embedder` to GHCR with the exact patch tag, rolling minor tag, and `latest`.
4. Creates the annotated `v<version>` tag and GitHub Release.

## Verify a release

Check the Release workflow jobs, the exact GitHub Release and tag, and all three GHCR image tags before calling a version published. The tag resolves to the release pull request's merge commit. `version.txt` and `.release-please-manifest.json` agree on the published version. A published version is separate from the version running in Coolify.

Release Please marks an open release pull request `autorelease: pending`. This repository sets `skip-github-release: true` because the Release workflow creates the images, tag and GitHub Release. The `publish-release` job marks the merged pull request `autorelease: tagged` after publication succeeds. A merged release pull request with the pending label blocks the next release pull request, even when the tag and GitHub Release exist.

Use read-only checks before correcting release state:

```bash
gh run list --workflow release.yml --limit 5
gh pr list --state merged --label 'autorelease: pending'
gh pr view <release-pr> --json labels,mergeCommit,files
gh release view v<version>
git ls-remote --tags origin "v<version>^{}"
```

Compare the peeled tag SHA (`^{}`) with the release pull request's merge commit. Check that the workflow published all three images and the GitHub Release. If a published release retains a pending label, the maintainer checks that `autorelease: tagged` exists in the repository and creates it if it is absent:

```bash
gh label list --limit 1000 --json name --jq '.[].name'
gh label create 'autorelease: tagged' --color '0E8A16' --description 'Published release'
```

Run the `gh label create` command only when the list lacks that label. Add the published label first, verify it, then remove the pending label and verify the final state:

```bash
gh pr edit <release-pr> --add-label 'autorelease: tagged'
gh pr view <release-pr> --json labels --jq '[.labels[].name]'
gh pr edit <release-pr> --remove-label 'autorelease: pending'
gh pr view <release-pr> --json labels --jq '[.labels[].name]'
```

If the Release Please job logs `There are untagged, merged release PRs outstanding - aborting`, inspect the pending merged pull requests and the release artifacts. A workflow marked successful does not prove a release pull request exists. After correcting a verified release label, a subsequent Release workflow run evaluates the commits after that release and creates or updates the next release pull request. Do not move a published tag or manually bump `version.txt` to clear a pending label.

## Recover a failed release

When a `Release` workflow run on `main` fails partway through, inspect the run, the candidate manifests, and the release tags before rerunning jobs:

```bash
gh run list --workflow release.yml --limit 5
gh run view <run-id>
for name in web api embedder; do
  docker buildx imagetools inspect "ghcr.io/naveenkharwar/ink-$name:candidate-<sha>"
done
for name in web api embedder; do
  docker buildx imagetools inspect "ghcr.io/naveenkharwar/ink-$name:<version>"
done
```

GitHub's **Re-run failed jobs** action on the failed `Release` run is safe for the latest release commit in each stage:

- **`candidate-images` failure:** Nothing is promoted and no tag or GitHub Release exists. Rerunning failed jobs rebuilds the missing candidate image(s), verifies `CI`, and runs `promote` and `publish-release`.
- **`verify-ci` failure:** Nothing is promoted and no tag or GitHub Release exists. Resolve or rerun `CI` on the release commit, or run `Embedder` on `main` (`workflow_dispatch`) when embedder test evidence is missing, expired, or failed, then rerun failed jobs on the `Release` run; existing candidate images are reused without rebuilding.
- **`promote` failure:** Candidate images already exist in GHCR. Rerunning failed jobs re-verifies `CI`, release origin, tag ownership, version ordering, candidate manifests, and exact-version digest immutability before idempotently writing `<exact>`, `<major>.<minor>`, and `latest` for all three images.
- **`publish-release` failure:** All three release image tags already exist. Rerunning failed jobs re-verifies `CI`, extracts release notes directly from the release commit, verifies that an existing `v<version>` tag points to the release commit SHA, creates or updates the GitHub Release, and idempotently updates the merged release pull request label to `autorelease: tagged`.

Do not rerun a failed `Release` workflow for an older version after a higher version is published; the rolling-tag guard rejects out-of-order promotion. Do not use **Re-run all jobs** on an already-published release; rebuilding candidates with a different digest is rejected by the exact-version immutability check. Never move a published `v<version>` tag or manually edit `version.txt` to retry a release.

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

The live `app.withink.app` deployment reads `compose.private.yaml` from `main`, which extends `compose.yaml`. Keep both external networks and the trusted proxy addresses intact. In Coolify, reload the Compose definition, set the resource's `INK_VERSION` environment variable to the exact release, and redeploy. Check the deployment log, confirm that `web`, `api` and `embedder` run the same image tag and report healthy, then check the public sign-in and writer flows.

The live hosted Supabase database does **not** run `docker compose run --rm api node dist/scripts/migrate.js` or `pnpm db:migrate`. Apply any required hosted migrations through the procedure specified in the release notes before switching the live images.

For a rollback, pin the previous exact version and redeploy. The release notes state any database compatibility limits; a rollback does not reverse migrations automatically.

### Onboarding compatibility

Keep the original `ONBOARDING_ROLLOUT_AT` value in the API environment on every deployment, including retries and rollbacks. The API uses that UTC instant to classify accounts without an onboarding record. Migration `0016_writer_onboarding.sql` defines the onboarding table and backfills accounts that exist when it runs.

The first onboarding rollout uses a one-time cutover. For routine deployments, follow the release notes for migration requirements. When a release changes onboarding or authentication, check an existing empty account and a fresh sign-up. Check code delivery, password links, completion, skip, replay, and sign-out.
