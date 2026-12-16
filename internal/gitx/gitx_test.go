// SPDX-License-Identifier: Apache-2.0

package gitx

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// Repo makes a temp repository with an identity, for tests in other packages too.
func Repo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	for _, args := range [][]string{{"init", "-q", "-b", "main"}, {"config", "user.email", "t@t"}, {"config", "user.name", "t"}, {"config", "commit.gpgsign", "false"}} {
		if out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	return dir
}

func write(t *testing.T, dir, rel, body string) {
	t.Helper()
	p := filepath.Join(dir, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func commit(t *testing.T, dir string) {
	t.Helper()
	if _, err := Run(dir, "add", "-A"); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(dir, "commit", "-q", "-m", "c"); err != nil {
		t.Fatal(err)
	}
}

func TestDiffWorkingModifiedAndUntracked(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "a.txt", "one\ntwo\n")
	commit(t, dir)
	write(t, dir, "a.txt", "one\n2\n")
	write(t, dir, "b.txt", "x\ny\n")
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || files[0].Path() != "a.txt" || files[0].Status != "modified" || files[1].Path() != "b.txt" || files[1].Status != "added" {
		t.Fatalf("%+v", files)
	}
	b := files[1]
	if b.Added != 2 || len(b.Lines) != 2 || b.Lines[1].Text != "y" || b.Lines[1].New != 2 || len(b.Hunks) != 1 {
		t.Fatalf("untracked: %+v", b)
	}
}

func TestDiffUntrackedSpacesUnicode(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "seed", "s\n")
	commit(t, dir)
	write(t, dir, "a b/ñ.go", "package x\n")
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != 1 || files[0].Path() != "a b/ñ.go" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestDiffTrackedUnicodePath(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "dữ liệu.txt", "a\n")
	commit(t, dir)
	write(t, dir, "dữ liệu.txt", "b\n")
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != 1 || files[0].Path() != "dữ liệu.txt" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestDiffUnbornHead(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "new.txt", "hi\n")
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != 1 || files[0].Status != "added" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestNotARepo(t *testing.T) {
	if _, err := DiffWorking(t.TempDir(), "HEAD", nil); !errors.Is(err, ErrNotARepo) {
		t.Fatalf("err = %v", err)
	}
}

func TestIgnoreExcludes(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "x.lock", "1\n")
	write(t, dir, "y.go", "1\n")
	commit(t, dir)
	write(t, dir, "x.lock", "2\n")
	write(t, dir, "y.go", "2\n")
	write(t, dir, "z.lock", "new\n")
	files, err := DiffWorking(dir, "HEAD", []string{"*.lock"})
	if err != nil || len(files) != 1 || files[0].Path() != "y.go" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestBinaryUntracked(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "seed", "s\n")
	commit(t, dir)
	write(t, dir, "img.bin", "\x00\x01\x02")
	files, _ := DiffWorking(dir, "HEAD", nil)
	if len(files) != 1 || files[0].Status != "binary" || len(files[0].Lines) != 0 {
		t.Fatalf("%+v", files)
	}
}

func TestDiffAtAndShow(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "a.txt", "1\n")
	commit(t, dir)
	write(t, dir, "a.txt", "2\n")
	commit(t, dir)
	write(t, dir, "a.txt", "dirty\n")
	write(t, dir, "u.txt", "untracked\n")
	files, err := DiffAt(dir, "HEAD~1", "HEAD", nil)
	if err != nil || len(files) != 1 || files[0].Lines[1].Text != "2" {
		t.Fatalf("%+v %v", files, err)
	}
	if b, ok := Show(dir, "HEAD~1", "a.txt"); !ok || string(b) != "1\n" {
		t.Fatalf("show = %q %v", b, ok)
	}
	if _, ok := Show(dir, "HEAD", "nope.txt"); ok {
		t.Fatal("show of a missing path succeeded")
	}
}

func TestStatusSignatureChangesOnEdit(t *testing.T) {
	dir := Repo(t)
	write(t, dir, "a.txt", "aaaa\n")
	commit(t, dir)
	write(t, dir, "a.txt", "bbbb\n")
	s1, err := StatusSignature(dir)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(10 * time.Millisecond)
	write(t, dir, "a.txt", "cccc\n") // same size, same status line
	s2, _ := StatusSignature(dir)
	if s1 == s2 {
		t.Fatal("signature did not change on a same-size edit")
	}
}
