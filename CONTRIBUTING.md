# Contributing

Ink is not currently accepting external contributions (pull requests, issues, or feature requests).

The source is public under the MIT licence in [LICENSE.md](./LICENSE.md): you can read it, run it yourself, and use it under that licence. [docs/development.md](./docs/development.md) sets it up on your own computer.

## Branches

Branches are short-lived and start from the current target branch. Their names use lowercase words separated by hyphens after the slash:

- `feature/short-description` for features and enhancements.
- `bug/short-description` for fixes intended for the next release.
- `hotfix/short-description` for urgent fixes to a released version.

For example, `feature/versioned-releases`. Branch names contain no task IDs. Feature and bug pull requests target `main`. Hotfixes start from the affected release and return to `main`.

## Commits

Use concise Conventional Commits:

```text
type(scope): imperative summary
```

The scope is optional. Use lowercase types such as `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci`, `style`, `chore`, or `revert`. Write the summary as an imperative, such as `add` rather than `added`, without a trailing period. Aim for at most 50 characters for the whole subject and never exceed 72.

```text
feat(echoes): add related writing
fix(files): preserve selection
```

Omit the body when the subject tells the whole story. When context is needed, leave a blank line after the subject and explain why the change is needed rather than repeating the diff. Wrap body lines at 72 characters, use `-` for bullets, and put references at the end. Breaking changes, security fixes, data migrations, and reverts include a body that describes the impact and any required action. Mark breaking changes with `!` and a `BREAKING CHANGE:` footer where appropriate.

Keep related changes in reviewable commits. Commit messages contain no filler, emoji, task IDs, or tool attribution. Never commit secrets, local data, or generated build artifacts unless the project explicitly tracks them.

## Pull requests

Describe the problem, the change, and how the change is tested. Call out limitations and migration or compatibility concerns. Keep unrelated work separate and resolve review feedback before merging.

The pull request title follows the same Conventional Commit form as a commit subject. Release Please uses the commits on `main` to choose the next version and write the release notes. Required CI checks pass before merge. The maintainer controls release and merge timing.

## Changelog

Release Please maintains [CHANGELOG.md](./CHANGELOG.md) from Conventional Commits. Pull requests do not edit it directly. A `feat` creates a minor release, a `fix` creates a patch release, and a `!` or `BREAKING CHANGE:` creates a major release. Other commit types appear only when the release configuration includes them.

## Releases

Ink uses Semantic Versioning. A release tag has the form `vMAJOR.MINOR.PATCH`, starting at `v0.1.0`. Public launch is `v1.0.0`.

- PATCH releases contain safe drop-in fixes, security patches, dependency updates, documentation and CI changes. They add no required environment variables or breaking configuration.
- MINOR releases contain backwards-compatible features, optional environment variables and additive database migrations.
- MAJOR releases contain breaking operator changes, manual migration steps or incompatible database changes. The public launch milestone is `v1.0.0`.

Release Please keeps a release pull request up to date. A merged code pull request is not a published release. Merging the release pull request changes `version.txt` and starts image publication; the workflow creates the version tag after every image is ready. The live deployment uses a separately pinned exact version. [The release guide](./docs/releasing.md) covers verification, the release pull request label, and deployment.

If you find a security issue, please report it privately rather than opening a public issue.
