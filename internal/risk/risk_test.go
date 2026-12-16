// SPDX-License-Identifier: Apache-2.0

package risk

import (
	"bytes"
	"strings"
	"testing"

	"github.com/namdang-fdp/why/internal/diff"
	"github.com/namdang-fdp/why/internal/testrepo"
)

var zigLike = &Lang{
	TestDecl:    []string{"test \""},
	AssertNames: []string{"try testing.expect", "try std.testing.expect"},
	SkipNames:   []string{"error.SkipZigTest"},
}

func fileOf(status string, rows ...string) *diff.File {
	f := &diff.File{OldPath: "a.zig", NewPath: "a.zig", Status: status}
	for i, r := range rows {
		k := diff.Context
		switch r[0] {
		case '+':
			k = diff.Add
		case '-':
			k = diff.Del
		}
		f.Lines = append(f.Lines, diff.Line{Kind: k, Old: uint32(i + 1), New: uint32(i + 1), Text: r[1:]})
	}
	return f
}

func TestDeletedTestIsSignalMovedIsNot(t *testing.T) {
	r, _ := scan(fileOf("modified", " fn thing() void {}", "-test \"thing handles zero\" {", "-    try testing.expect(thing(0));", "-}"), zigLike)
	if r.Removed != 1 || !r.Certain() {
		t.Fatalf("%+v", r)
	}
	moved, _ := scan(fileOf("modified", "-test \"t\" {", "-    try testing.expect(x);", "+test \"t\" {", "+    try testing.expect(x);"), zigLike)
	if moved.Any() {
		t.Fatalf("moved: %+v", moved)
	}
}

func TestAddedSkip(t *testing.T) {
	r, rows := scan(fileOf("modified", " test \"flaky\" {", "+    if (true) return error.SkipZigTest;", "     try testing.expect(thing());", " }"), zigLike)
	if r.Skipped != 1 || !r.Certain() || !rows[1] {
		t.Fatalf("%+v %v", r, rows)
	}
}

func TestFewerAssertsIsNotCertain(t *testing.T) {
	r, _ := scan(fileOf("modified", " test \"t\" {", "-    try testing.expect(a);", "-    try testing.expect(b);", "+    try testing.expect(a and b);", " }"), zigLike)
	if r.FewerAsserts != 1 || r.Certain() || !r.Any() {
		t.Fatalf("%+v", r)
	}
}

func TestQuotedVocabularyIsData(t *testing.T) {
	r, _ := scan(fileOf("modified", "+const words = .{ \"error.SkipZigTest\" };", "+// `error.SkipZigTest` in a comment"), zigLike)
	if r.Any() {
		t.Fatalf("%+v", r)
	}
}

func TestDeletedTestFile(t *testing.T) {
	r, _ := scan(fileOf("deleted", "-test \"a\" {", "-}", "-test \"b\" {", "-}"), zigLike)
	if !r.FileDeleted || r.Removed != 2 {
		t.Fatalf("%+v", r)
	}
}

func TestLangForPath(t *testing.T) {
	for path, want := range map[string]bool{"x_test.go": true, "a.tsx": true, "b.py": true, "t.bats": true, "README.md": false} {
		if (ForPath(path) != nil) != want {
			t.Errorf("%s: %v", path, ForPath(path))
		}
	}
}

func TestReportAndExitCodes(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a_test.go", "package a\n\nfunc TestA(t *testing.T) {\n\tt.Error(1)\n}\n\nfunc TestB(t *testing.T) {\n\tt.Error(2)\n\tt.Error(3)\n}\n")
	testrepo.Commit(t, dir)

	var out bytes.Buffer
	if code := Run(&out, dir, "HEAD", nil, nil, false); code != 0 || !strings.Contains(out.String(), "nothing weakened") {
		t.Fatalf("clean: %d %q", code, out.String())
	}

	// One assertion fewer: shown, but only fails with strict.
	testrepo.Write(t, dir, "a_test.go", "package a\n\nfunc TestA(t *testing.T) {\n\tt.Error(1)\n}\n\nfunc TestB(t *testing.T) {\n\tt.Error(2)\n}\n")
	out.Reset()
	if code := Run(&out, dir, "HEAD", nil, nil, false); code != 0 || !strings.Contains(out.String(), "1 fewer assertion") {
		t.Fatalf("fewer: %d %q", code, out.String())
	}
	if code := Run(&out, dir, "HEAD", nil, nil, true); code != 1 {
		t.Fatalf("strict: %d", code)
	}

	// A removed test fails, and the report names the file and the line.
	testrepo.Write(t, dir, "a_test.go", "package a\n\nfunc TestA(t *testing.T) {\n\tt.Error(1)\n}\n")
	out.Reset()
	code := Run(&out, dir, "HEAD", nil, nil, false)
	want := "\n a_test.go  1 test removed, 2 fewer assertions\n   7  - func TestB(t *testing.T) {\n\n 1 file checks less than it did: 1 test removed, 2 fewer assertions\n\n"
	if code != 1 || out.String() != want {
		t.Fatalf("removed: %d\n%q\nwant\n%q", code, out.String(), want)
	}

	out.Reset()
	if code := Run(&out, t.TempDir(), "HEAD", nil, nil, false); code != 1 || !strings.Contains(out.String(), "not a git repository") {
		t.Fatalf("not a repo: %d %q", code, out.String())
	}
}
