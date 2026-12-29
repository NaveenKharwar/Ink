#!/usr/bin/env bash
set -euo pipefail

version=${1:?usage: release-notes.sh MAJOR.MINOR.PATCH [changelog]}
changelog=${2:-CHANGELOG.md}

if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Release versions use MAJOR.MINOR.PATCH" >&2
  exit 1
fi

if [ ! -f "$changelog" ]; then
  echo "$changelog does not exist" >&2
  exit 1
fi

if ! notes=$(
  awk -v version="$version" '
    !found && $0 ~ /^## / {
      line = substr($0, 4)
      if (substr(line, 1, 1) == "[") {
        line = substr(line, 2)
      }
      if (index(line, version) == 1) {
        after = substr(line, length(version) + 1, 1)
        if (after == "]" || after == "" || after ~ /^[[:space:]]$/) {
          found = 1
          next
        }
      }
    }
    found && /^## / {
      exit
    }
    found {
      if ($0 ~ /^[[:space:]]*$/) {
        if (started) {
          blanks = blanks "\n"
        }
        next
      }
      printf "%s%s\n", blanks, $0
      blanks = ""
      started = 1
    }
    END {
      if (!found) {
        exit 2
      }
    }
  ' "$changelog"
); then
  echo "$changelog has no release section for $version" >&2
  exit 1
fi

if ! grep -q '[^[:space:]]' <<< "$notes"; then
  echo "The $version section in $changelog is empty" >&2
  exit 1
fi

printf '%s\n' "$notes"
