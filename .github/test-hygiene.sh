#!/usr/bin/env bash
set -euo pipefail

script_path="$(cd "$(dirname "$0")" && pwd)/hygiene.sh"
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT

# Assemble test tokens dynamically so this test script does not match hygiene patterns.
bad_task="INK""-42"
bad_link="https://notion"".""so/example"
bad_tool="clau""de"
zero_sha="0000000000000000000000000000000000000000"

new_repo() {
  local dir="$1"
  mkdir -p "$dir"
  git -C "$dir" init -q -b main
  git -C "$dir" config user.name "Test Writer"
  git -C "$dir" config user.email "writer@example.invalid"
  printf 'hello\n' > "$dir/README.md"
  git -C "$dir" add README.md
  git -C "$dir" commit -q -m "docs: initial commit"
}

run_hygiene() {
  local dir="$1"
  shift
  (cd "$dir" && env -u GITHUB_HEAD_REF bash "$script_path" "$@")
}

# 1. Clean multi-commit push passes.
repo1="$fixture/multi-clean"
new_repo "$repo1"
base1=$(git -C "$repo1" rev-parse HEAD)
printf 'line 2\n' >> "$repo1/README.md"
git -C "$repo1" commit -q -am "feat: add first note"
printf 'line 3\n' >> "$repo1/README.md"
git -C "$repo1" commit -q -am "fix: adjust spacing"
run_hygiene "$repo1" "$base1" > /dev/null

# 2. Multi-commit push with a banned token in an earlier commit fails.
repo2="$fixture/multi-dirty"
new_repo "$repo2"
base2=$(git -C "$repo2" rev-parse HEAD)
printf 'line 2\n' >> "$repo2/README.md"
git -C "$repo2" commit -q -am "feat: track $bad_task"
printf 'line 3\n' >> "$repo2/README.md"
git -C "$repo2" commit -q -am "fix: clean follow-up"
! run_hygiene "$repo2" "$base2" > /dev/null 2>&1

# 3. Single squash/direct commit with a banned link fails.
repo3="$fixture/direct-dirty"
new_repo "$repo3"
base3=$(git -C "$repo3" rev-parse HEAD)
printf 'line 2\n' >> "$repo3/README.md"
git -C "$repo3" commit -q -am "docs: see $bad_link"
! run_hygiene "$repo3" "$base3" > /dev/null 2>&1

# 4. Zero-SHA initial push scans HEAD history (passes when clean, fails when dirty).
run_hygiene "$repo1" "$zero_sha" > /dev/null
! run_hygiene "$repo2" "$zero_sha" > /dev/null 2>&1

# 5. Unavailable, empty, option-like, and non-ancestor base refs fail loudly.
! run_hygiene "$repo1" "" > /dev/null 2>&1
! run_hygiene "$repo1" "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" > /dev/null 2>&1
! run_hygiene "$repo1" "--all" > /dev/null 2>&1

git -C "$repo1" checkout -q -b other "$base1"
printf 'other\n' > "$repo1/other.txt"
git -C "$repo1" add other.txt
git -C "$repo1" commit -q -m "feat: side branch"
other_sha=$(git -C "$repo1" rev-parse HEAD)
git -C "$repo1" checkout -q main
! run_hygiene "$repo1" "$other_sha" > /dev/null 2>&1

# 6. Equal base and HEAD scans HEAD commit.
repo4="$fixture/equal-dirty"
new_repo "$repo4"
printf 'line 2\n' >> "$repo4/README.md"
git -C "$repo4" commit -q -am "chore: mention $bad_tool"
head4=$(git -C "$repo4" rev-parse HEAD)
! run_hygiene "$repo4" "$head4" > /dev/null 2>&1

# 7. Simulated PR merge commit when main advances during CI:
#    immutable PR base SHA succeeds (and catches dirty PR commits), while moved main fails closed.
repo5="$fixture/pr-main-advanced"
new_repo "$repo5"
pr_base=$(git -C "$repo5" rev-parse HEAD)
git -C "$repo5" checkout -q -b feature/example
printf 'pr change\n' > "$repo5/pr.txt"
git -C "$repo5" add pr.txt
git -C "$repo5" commit -q -m "feat: add clean change"
pr_head=$(git -C "$repo5" rev-parse HEAD)
# Build a detached merge commit at pr_base + pr_head (like refs/pull/N/merge).
git -C "$repo5" checkout -q --detach "$pr_base"
git -C "$repo5" merge -q --no-ff "$pr_head" -m "Merge pull request #1"
merge_commit=$(git -C "$repo5" rev-parse HEAD)
# Advance main independently while CI runs.
git -C "$repo5" checkout -q main
printf 'concurrent main change\n' > "$repo5/main.txt"
git -C "$repo5" add main.txt
git -C "$repo5" commit -q -m "docs: advance main"
git -C "$repo5" checkout -q --detach "$merge_commit"
# Immutable PR base SHA passes; advanced main ref fails closed (non-ancestor).
run_hygiene "$repo5" "$pr_base" > /dev/null
! run_hygiene "$repo5" "main" > /dev/null 2>&1

echo "Hygiene regression tests passed."
