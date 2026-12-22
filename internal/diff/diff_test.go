// SPDX-License-Identifier: Apache-2.0

package diff

import (
	"os"
	"testing"
)

func TestParseMixedFixture(t *testing.T) {
	raw, err := os.ReadFile("../../tests/fixtures/diffs/mixed.diff")
	if err != nil {
		t.Fatal(err)
	}
	files, err := Parse(string(raw))
	if err != nil {
		t.Fatal(err)
	}
	want := []struct {
		path, status   string
		added, removed uint32
	}{
		{"src/added.txt", "added", 1, 0},
		{"src/after.txt", "renamed", 0, 0},
		{"src/auth.rs", "modified", 2, 1},
		{"src/blob.bin", "binary", 0, 0},
		{"src/gone.txt", "deleted", 0, 2},
		{"src/list.txt", "modified", 2, 2},
	}
	if len(files) != len(want) {
		t.Fatalf("got %d files, want %d", len(files), len(want))
	}
	for i, w := range want {
		f := files[i]
		if f.Path() != w.path || f.Status != w.status || f.Added != w.added || f.Removed != w.removed {
			t.Errorf("file %d = %s %s +%d -%d, want %+v", i, f.Path(), f.Status, f.Added, f.Removed, w)
		}
	}
	if files[1].OldPath != "src/before.txt" || len(files[1].Hunks) != 0 {
		t.Errorf("rename lost its old path: %+v", files[1])
	}
	l := files[5]
	if len(l.Hunks) != 1 || l.Hunks[0].NewStart != 1 {
		t.Errorf("list.txt hunks = %+v", l.Hunks)
	}
}

func TestParseQuotedAndRenamed(t *testing.T) {
	raw := "diff --git a/a b/ñ.go b/a b/ñ.go\n" +
		"index 1111111..2222222 100644\n" +
		"--- a/a b/ñ.go\t\n" +
		"+++ b/a b/ñ.go\t\n" +
		"@@ -1 +1 @@\n" +
		"-old\r\n" +
		"+new\r\n" +
		"\\ No newline at end of file\n" +
		"diff --git a/old.go b/new.go\n" +
		"similarity index 90%\n" +
		"rename from old.go\n" +
		"rename to new.go\n" +
		"diff --git a/x.png b/x.png\n" +
		"Binary files a/x.png and b/x.png differ\n"
	files, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 3 {
		t.Fatalf("got %d files", len(files))
	}
	if files[0].Path() != "a b/ñ.go" || files[0].Status != "modified" {
		t.Errorf("spaced path: %q %s", files[0].Path(), files[0].Status)
	}
	if got := files[0].Lines; len(got) != 2 || got[0].Text != "old" || got[1].Text != "new" || got[0].Kind != Del || got[1].New != 1 {
		t.Errorf("lines: %+v", got)
	}
	if files[1].Status != "renamed" || files[1].OldPath != "old.go" || files[1].Path() != "new.go" {
		t.Errorf("rename: %+v", files[1])
	}
	if files[2].Status != "binary" || len(files[2].Lines) != 0 {
		t.Errorf("binary: %+v", files[2])
	}
}

func TestHunkSection(t *testing.T) {
	h, err := parseHunkHeader("@@ -12,7 +12,9 @@ fn validate_token")
	if err != nil || h.OldStart != 12 || h.NewStart != 12 || h.Section != "fn validate_token" {
		t.Fatalf("%+v %v", h, err)
	}
	h, err = parseHunkHeader("@@ -3 +4 @@")
	if err != nil || h.OldStart != 3 || h.NewStart != 4 || h.Section != "" {
		t.Fatalf("%+v %v", h, err)
	}
	for _, bad := range []string{"@@ nonsense @@", "not a header", "@@ -1,2 1,2 @@"} {
		if _, err := parseHunkHeader(bad); err == nil {
			t.Errorf("%q parsed", bad)
		}
	}
}

// A removed `-- comment` arrives as `--- comment`; inside a hunk it is a line, not a header.
func TestDashDashLineInsideHunk(t *testing.T) {
	raw := "diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1 @@\n--- old note\n++++ new\n"
	files, _ := Parse(raw)
	f := files[0]
	if f.Path() != "q.sql" || f.Status != "modified" || f.Removed != 1 || f.Added != 1 || f.Lines[0].Text != "-- old note" {
		t.Fatalf("%+v", f)
	}
}

func TestParseGitPathNames(t *testing.T) {
	for _, tc := range []struct{ name, raw, old, new, status string }{
		{"quoted", `diff --git "a/a\"b.txt" "b/a\"b.txt"` + "\n" + `--- "a/a\"b.txt"` + "\n" + `+++ "b/a\"b.txt"` + "\n@@ -1 +1 @@\n-1\n+2\n", `a"b.txt`, `a"b.txt`, "modified"},
		{"octal", `diff --git "a/\303\251.txt" "b/\303\251.txt"` + "\n" + `--- "a/\303\251.txt"` + "\n" + `+++ "b/\303\251.txt"` + "\n", "é.txt", "é.txt", "modified"},
		{"escapes, header only", `diff --git "a/\\\t\n\001" "b/\\\t\n\001"` + "\nold mode 100644\nnew mode 100755\n", "\\\t\n\x01", "\\\t\n\x01", "modified"},
		{"quoted rename", `diff --git a/old.txt "b/n\"w.txt"` + "\nsimilarity index 100%\nrename from old.txt\n" + `rename to "n\"w.txt"` + "\n", "old.txt", `n"w.txt`, "renamed"},
		{"quoted added", `diff --git "a/q\"" "b/q\""` + "\nnew file mode 100644\n--- /dev/null\n" + `+++ "b/q\""` + "\n", `q"`, `q"`, "added"},
		{"space b/ in a mode change", "diff --git a/x b/y b/x b/y\nold mode 100644\nnew mode 100755\n", "x b/y", "x b/y", "modified"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			files, err := Parse(tc.raw)
			if err != nil || len(files) != 1 {
				t.Fatalf("%+v %v", files, err)
			}
			if f := files[0]; f.OldPath != tc.old || f.NewPath != tc.new || f.Status != tc.status {
				t.Errorf("got %q -> %q %s", f.OldPath, f.NewPath, f.Status)
			}
		})
	}
}
