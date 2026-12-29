#!/usr/bin/env bash
set -euo pipefail

fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT

cat > "$fixture/git" <<'EOF'
#!/usr/bin/env bash
test "$1 $2 $3" = "rev-list -n 1" || exit 1
printf '%s\n' "${MOCK_TAG_SHA:-release-sha}"
EOF

cat > "$fixture/gh" <<'EOF'
#!/usr/bin/env bash
case "$1 $2" in
  "release view") printf '%s\n' "${MOCK_DRAFT:-false}" ;;
  "api repos/"*)
    [ "${MOCK_PR:-75}" != null ] || exit 1
    printf '%s\n' "${MOCK_PR:-75}"
    ;;
  "pr view")
    if [ -e "$MOCK_LABEL_FILE" ]; then
      cat "$MOCK_LABEL_FILE"
    else
      printf '%s\n' "${MOCK_LABELS:-[\"autorelease: pending\"]}"
    fi
    ;;
  "pr edit")
    printf '%s\n' "$*" >> "$MOCK_EDIT_FILE"
    if [ "${MOCK_EDIT_NOOP:-false}" = false ]; then
      if [ "$4" = --add-label ]; then
        printf '%s\n' '["autorelease: pending","autorelease: tagged"]' > "$MOCK_LABEL_FILE"
      else
        printf '%s\n' '["autorelease: tagged"]' > "$MOCK_LABEL_FILE"
      fi
    fi
    ;;
  "label list")
    if [ "${MOCK_LABEL_MISSING:-false}" = false ] || [ -e "$MOCK_CREATED_LABEL" ]; then
      printf '%s\n' 'autorelease: tagged'
    fi
    ;;
  "label create") touch "$MOCK_CREATED_LABEL" ;;
  *) exit 1 ;;
esac
EOF

chmod +x "$fixture/git" "$fixture/gh"
export PATH="$fixture:$PATH"
export GH_REPO=NaveenKharwar/Ink SHA=release-sha TAG=v0.1.0
export MOCK_EDIT_FILE="$fixture/edit"
export MOCK_LABEL_FILE="$fixture/labels"
export MOCK_CREATED_LABEL="$fixture/created-label"

bash .github/mark-release.sh
test "$(cat "$MOCK_EDIT_FILE")" = "$(printf '%s\n' \
  'pr edit 75 --add-label autorelease: tagged' \
  'pr edit 75 --remove-label autorelease: pending')"

rm "$MOCK_EDIT_FILE"
MOCK_LABELS='["autorelease: tagged"]' bash .github/mark-release.sh
test ! -e "$MOCK_EDIT_FILE"

rm "$MOCK_LABEL_FILE"
MOCK_LABEL_MISSING=true bash .github/mark-release.sh
test -e "$MOCK_CREATED_LABEL"
rm "$MOCK_EDIT_FILE" "$MOCK_LABEL_FILE" "$MOCK_CREATED_LABEL"

expect_fail() {
  local expected=$1
  shift
  local output
  if output=$(env "$@" bash .github/mark-release.sh 2>&1); then
    echo "Expected mark-release.sh to fail for: $*" >&2
    if [ -n "$output" ]; then
      echo "$output" >&2
    fi
    exit 1
  fi
  if [ -n "$expected" ]; then
    if ! grep -Fq -- "$expected" <<< "$output"; then
      echo "Expected error containing '$expected' for: $*" >&2
      echo "$output" >&2
      exit 1
    fi
  elif [ -n "$output" ]; then
    echo "Expected empty failure output for: $*" >&2
    echo "$output" >&2
    exit 1
  fi
}

expect_fail "::error::v0.1.0 does not point to release-sha." MOCK_TAG_SHA=wrong-sha
expect_fail "::error::v0.1.0 is not a published GitHub Release." MOCK_DRAFT=true
expect_fail "" MOCK_PR=null
expect_fail "::error::Release pull request #75 has no pending label." MOCK_LABELS='[]'
test ! -e "$MOCK_EDIT_FILE"
expect_fail "::error::Release pull request #75 has no published label." MOCK_EDIT_NOOP=true
test -e "$MOCK_EDIT_FILE"
test ! -e "$MOCK_LABEL_FILE"
