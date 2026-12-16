#!/usr/bin/env bash
# Differential check: the Zig lgtm this was ported from against bin/why.
# Same repository, same stdin script, then a diff of the normalised streams.
# Excluded on purpose: syntax `runs` (chroma is not lgtm's lexer).
set -euo pipefail

LGTM_BIN=${LGTM_BIN:?set LGTM_BIN to a built lgtm (zig-out/bin/lgtm)}
WHY_BIN=$(cd "$(dirname "$0")/../.." && pwd)/bin/why
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkrepo() {
	local d=$1
	mkdir -p "$d" && cd "$d"
	git init -q -b main && git config user.email t@t && git config user.name t && git config commit.gpgsign false
	printf 'package a\n\nfunc A() int {\n\treturn 1\n}\n' >a.go
	printf '# Title\n\nsome *text*\n' >README.md
	printf 'gone\nsoon\n' >gone.txt
	printf 'one\ntwo\nthree\nfour\nfive\n' >old.txt
	printf 'package a\n\nimport "testing"\n\nfunc TestA(t *testing.T) {\n\tt.Error(1)\n}\n' >a_test.go
	git add -A && git commit -q -m init
	printf 'package a\n\nfunc A() int {\n\treturn 2\n}\n' >a.go
	printf '# Title\n\nsome **text**\n' >README.md
	rm gone.txt
	git mv old.txt new.txt && printf 'six\n' >>new.txt
	mkdir -p 'a b' && printf 'untracked ñ\n' >'a b/ñ.txt'
	printf 'package a\n' >a_test.go
	cd - >/dev/null
}

# drive <bin> <repo> <out>: the GUI's side of one session.
drive() {
	local bin=$1 repo=$2 out=$3
	{
		sleep 1
		echo '{"type":"open","path":"a.go"}'
		sleep 0.3
		echo '{"type":"comment","path":"a.go","new":4,"old":0,"text":"why <2> & not 3?","pane":""}'
		echo '{"type":"comment","path":"a.go","new":0,"old":4,"text":"removed one","pane":""}'
		echo '{"type":"comment","path":"a.go","new":4,"old":0,"text":"   ","pane":""}'
		sleep 0.3
		echo '{"type":"mark"}'
		sleep 0.3
		printf 'package a\n\n// A is two.\nfunc A() int {\n\treturn 2\n}\n' >"$repo/a.go"
		sleep 1.5
		echo '{"type":"open","path":"new.txt"}'
		echo '{"type":"uncomment","id":2}'
		echo '{"type":"submit","pane":""}'
		sleep 0.5
	} | (cd "$repo" && "$bin" __review x) >"$out"
}

normalise() {
	sed -e "s#$1#REPO#g" -e 's#\.lgtm/phone-review-#.why/review-#g' "$2" |
		jq -cS 'select(.type != "hello") | del(.lines[]?.runs)' | awk '!seen[$0]++' # timing makes repeats differ; compare distinct messages in order
}

mkrepo "$work/zig"
mkrepo "$work/go"
drive "$LGTM_BIN" "$work/zig" "$work/zig.out" &
drive "$WHY_BIN" "$work/go" "$work/go.out" &
wait

status=0
for d in zig go; do
	echo "$d: $(normalise "$work/$d" "$work/$d.out" | jq -r .type | sort | uniq -c | tr -s ' \n' ' ')"
done
if diff <(normalise "$work/zig" "$work/zig.out") <(normalise "$work/go" "$work/go.out"); then
	echo "__review: same"
else
	status=1
fi

for d in zig go; do
	bin=$LGTM_BIN
	[ $d = go ] && bin=$WHY_BIN
	(cd "$work/$d" && "$bin" risk >/dev/null 2>&1 && echo 0 || echo $?) >"$work/$d.risk"
done
if diff "$work/zig.risk" "$work/go.risk"; then
	echo "risk exit code: same ($(cat "$work/go.risk"))"
else
	status=1
fi
exit $status
