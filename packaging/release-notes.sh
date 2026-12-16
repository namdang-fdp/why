#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# release-notes.sh vX.Y.Z: fail unless every version in the repo is X.Y.Z, then print
# that version's CHANGELOG section, which becomes the GitHub Release's notes.
set -euo pipefail
cd "$(dirname "$0")/.."

tag=${1:?usage: release-notes.sh vX.Y.Z}
want=${tag#v}
fail=0
check() {
	if [ "$2" != "$want" ]; then
		echo "tag $tag but $1 says ${2:-nothing}" >&2
		fail=1
	fi
}
check cmd/why/main.go "$(sed -n 's/^const version = "\(.*\)"/\1/p' cmd/why/main.go)"
check gui/src-tauri/tauri.conf.json "$(sed -n 's/^  "version": "\(.*\)",/\1/p' gui/src-tauri/tauri.conf.json)"
check gui/src-tauri/Cargo.toml "$(sed -n 's/^version = "\(.*\)"/\1/p' gui/src-tauri/Cargo.toml)"

# The section runs from its heading to the next one; link definitions are left out.
notes=$(awk -v v="$want" '
	/^## \[/ { on = index($0, "## [" v "]") == 1; next }
	on && !/^\[[^]]+\]: / { print }
' CHANGELOG.md | sed '/./,$!d')
if [ -z "$notes" ]; then
	echo "CHANGELOG.md has no section for $want" >&2
	fail=1
fi
[ "$fail" = 0 ] || exit 1
printf '%s\n' "$notes"
