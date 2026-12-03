#!/usr/bin/env bash
set -euo pipefail

: "${GH_REPO:?}"
: "${SHA:?}"
: "${TAG:?}"

tag_sha=$(git rev-list -n 1 "$TAG")
if [ "$tag_sha" != "$SHA" ]; then
  echo "::error::$TAG does not point to $SHA."
  exit 1
fi

if [ "$(gh release view "$TAG" --json isDraft --jq '.isDraft')" != false ]; then
  echo "::error::$TAG is not a published GitHub Release."
  exit 1
fi

pr=$(gh api "repos/$GH_REPO/commits/$SHA/pulls" \
  --jq '[.[] | select(.merged_at != null and .base.ref == "main" and (.head.ref | startswith("release-please--")))] | if length == 1 then .[0].number else error("expected one merged release pull request") end')
labels=$(gh pr view "$pr" --json labels --jq '[.labels[].name]')

if jq -e 'index("autorelease: tagged") != null and index("autorelease: pending") == null' <<< "$labels" > /dev/null; then
  exit 0
fi
if ! jq -e 'index("autorelease: pending") != null' <<< "$labels" > /dev/null; then
  echo "::error::Release pull request #$pr has no pending label."
  exit 1
fi

gh pr edit "$pr" --remove-label 'autorelease: pending' --add-label 'autorelease: tagged'
labels=$(gh pr view "$pr" --json labels --jq '[.labels[].name]')
if ! jq -e 'index("autorelease: tagged") != null and index("autorelease: pending") == null' <<< "$labels" > /dev/null; then
  echo "::error::Release pull request #$pr is not marked published."
  exit 1
fi
