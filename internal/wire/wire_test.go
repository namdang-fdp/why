// SPDX-License-Identifier: Apache-2.0

package wire

import (
	"bytes"
	"os"
	"strings"
	"testing"
)

func fixture(t *testing.T, name, typ string) string {
	b, err := os.ReadFile("../../tests/fixtures/wire/" + name)
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(l, `{"type":"`+typ+`"`) {
			return l + "\n"
		}
	}
	t.Fatalf("no %s line in %s", typ, name)
	return ""
}

func TestOutboundFixture(t *testing.T) {
	cases := map[string]any{
		"hello": Hello{Type: "hello", Protocol: Protocol, Version: "0.1.0"},
		"files": Files{Type: "files", Repo: "/Users/me/code/lgtm", Files: []FileEntry{{"src/retry.zig", "modified", 3, 1, 1}}},
		"file": FileView{Type: "file", Path: "src/retry.zig", Status: "modified",
			Lines: []Line{
				{"context", 1, 1, "const max = 3;", [][3]uint32{{0, 5, 4}, {12, 1, 3}}},
				{"del", 2, 0, "fn retry() void {}", [][3]uint32{}},
				{"add", 0, 2, "fn retry(n: u32) void {}", [][3]uint32{}},
			},
			Hunks: []HunkHead{{0, ""}},
			Notes: []Note{{1, 2, "cap this?", "open", false}},
		},
		"noted": Noted{Type: "noted", OK: true, ID: 1},
		"error": Error{Type: "error", Message: "not a git repository: /Users/me/code/lgtm"},
	}
	for typ, v := range cases {
		var b bytes.Buffer
		if err := Write(&b, v); err != nil {
			t.Fatal(err)
		}
		if want := fixture(t, "outbound.jsonl", typ); b.String() != want {
			t.Errorf("%s:\n got %s want %s", typ, b.String(), want)
		}
	}
}

func TestInboundFixture(t *testing.T) {
	in, err := Parse([]byte(fixture(t, "inbound.jsonl", "comment")))
	if err != nil || in.Path != "src/retry.zig" || in.Old != 2 || in.New != 0 || in.Text != "why remove it?" {
		t.Fatalf("%+v %v", in, err)
	}
	in, err = Parse([]byte(fixture(t, "inbound.jsonl", "uncomment")))
	if err != nil || in.ID == nil || *in.ID != 1 {
		t.Fatalf("%+v %v", in, err)
	}
	for _, typ := range []string{"open", "submit", "review"} {
		if _, err := Parse([]byte(fixture(t, "inbound.jsonl", typ))); err != nil {
			t.Errorf("%s: %v", typ, err)
		}
	}
	for _, bad := range []string{`{"type":"open"}`, `{"type":"comment","path":"a"}`, `{"type":"uncomment"}`, `nope`, `{}`} {
		if _, err := Parse([]byte(bad)); err == nil {
			t.Errorf("%s parsed", bad)
		}
	}
}

func TestEmptySlicesAreArrays(t *testing.T) {
	var b bytes.Buffer
	if err := Write(&b, FileView{Type: "file", Lines: []Line{}, Hunks: []HunkHead{}, Notes: []Note{}}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(b.String(), "null") {
		t.Fatal(b.String())
	}
	b.Reset()
	if err := Write(&b, Line{Text: "<a & b>"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.String(), "<a & b>") {
		t.Fatal(b.String())
	}
}
