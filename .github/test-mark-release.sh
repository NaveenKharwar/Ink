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

! MOCK_TAG_SHA=wrong-sha bash .github/mark-release.sh
! MOCK_DRAFT=true bash .github/mark-release.sh
! MOCK_PR=null bash .github/mark-release.sh
! MOCK_LABELS='[]' bash .github/mark-release.sh
test ! -e "$MOCK_EDIT_FILE"
! MOCK_EDIT_NOOP=true bash .github/mark-release.sh
test -e "$MOCK_EDIT_FILE"
test ! -e "$MOCK_LABEL_FILE"
