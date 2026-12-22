// SPDX-License-Identifier: Apache-2.0

package gitx

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/namdang-fdp/why/internal/testrepo"
)

func TestDiffWorkingModifiedAndUntracked(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.txt", "one\ntwo\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "one\n2\n")
	testrepo.Write(t, dir, "b.txt", "x\ny\n")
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
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "seed", "s\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a b/ñ.go", "package x\n")
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != 1 || files[0].Path() != "a b/ñ.go" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestDiffTrackedUnicodePath(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "dữ liệu.txt", "a\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "dữ liệu.txt", "b\n")
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != 1 || files[0].Path() != "dữ liệu.txt" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestDiffUnbornHead(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "new.txt", "hi\n")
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
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "x.lock", "1\n")
	testrepo.Write(t, dir, "y.go", "1\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "x.lock", "2\n")
	testrepo.Write(t, dir, "y.go", "2\n")
	testrepo.Write(t, dir, "z.lock", "new\n")
	files, err := DiffWorking(dir, "HEAD", []string{"*.lock"})
	if err != nil || len(files) != 1 || files[0].Path() != "y.go" {
		t.Fatalf("%+v %v", files, err)
	}
}

func TestBinaryUntracked(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "seed", "s\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "img.bin", "\x00\x01\x02")
	files, _ := DiffWorking(dir, "HEAD", nil)
	if len(files) != 1 || files[0].Status != "binary" || len(files[0].Lines) != 0 {
		t.Fatalf("%+v", files)
	}
}

func TestDiffAtAndShow(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.txt", "1\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "2\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "dirty\n")
	testrepo.Write(t, dir, "u.txt", "untracked\n")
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
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.txt", "aaaa\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "bbbb\n")
	s1, err := StatusSignature(dir)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(10 * time.Millisecond)
	testrepo.Write(t, dir, "a.txt", "cccc\n") // same size, same status line
	s2, _ := StatusSignature(dir)
	if s1 == s2 {
		t.Fatal("signature did not change on a same-size edit")
	}
}

func TestStatusSignatureChangesOnCleanCommit(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.txt", "a\n")
	testrepo.Commit(t, dir)
	s1, _ := StatusSignature(dir)
	testrepo.Git(t, dir, "commit", "--allow-empty", "-m", "moved")
	s2, _ := StatusSignature(dir)
	if s1 == s2 {
		t.Fatal("signature did not change when HEAD moved on a clean tree")
	}
}

func TestDiffPathsIgnorePrefixConfig(t *testing.T) {
	for _, key := range []string{"diff.noprefix", "diff.mnemonicPrefix"} {
		t.Run(key, func(t *testing.T) {
			dir := testrepo.New(t)
			testrepo.Git(t, dir, "config", key, "true")
			testrepo.Write(t, dir, "a/x.txt", "1\n")
			testrepo.Write(t, dir, "b/x.txt", "1\n")
			testrepo.Commit(t, dir)
			testrepo.Write(t, dir, "a/x.txt", "2\n")
			testrepo.Write(t, dir, "b/x.txt", "2\n")
			files, err := DiffWorking(dir, "HEAD", nil)
			if err != nil || len(files) != 2 {
				t.Fatalf("%+v %v", files, err)
			}
			for i, want := range []string{"a/x.txt", "b/x.txt"} {
				if files[i].OldPath != want || files[i].NewPath != want {
					t.Errorf("got %q -> %q, want %q", files[i].OldPath, files[i].NewPath, want)
				}
			}
		})
	}
}

func TestDiffQuotedPath(t *testing.T) {
	dir := testrepo.New(t)
	names := []string{"a\"b.txt", "tab\there.txt", "é.txt"}
	for _, n := range names {
		testrepo.Write(t, dir, n, "1\n")
	}
	testrepo.Commit(t, dir)
	for _, n := range names {
		testrepo.Write(t, dir, n, "2\n")
	}
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != len(names) {
		t.Fatalf("%+v %v", files, err)
	}
	for i, n := range names {
		if files[i].OldPath != n || files[i].NewPath != n {
			t.Errorf("got %q -> %q, want %q", files[i].OldPath, files[i].NewPath, n)
		}
	}
}

func TestUntrackedSymlinkShowsItsTarget(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "seed", "s\n")
	testrepo.Commit(t, dir)
	links := []struct{ name, target string }{{"dangling", "/nonexistent"}, {"dir", "/etc"}, {"file", "/etc/passwd"}}
	for _, l := range links {
		if err := os.Symlink(l.target, filepath.Join(dir, l.name)); err != nil {
			t.Fatal(err)
		}
	}
	files, err := DiffWorking(dir, "HEAD", nil)
	if err != nil || len(files) != len(links) {
		t.Fatalf("%+v %v", files, err)
	}
	for i, l := range links {
		if f := files[i]; f.Path() != l.name || f.Status != "added" || len(f.Lines) != 1 || f.Lines[0].Text != l.target {
			t.Errorf("%s: %+v", l.name, f)
		}
	}
}

func TestStatusSignatureChangesOnSymlinkRetarget(t *testing.T) {
	dir := testrepo.New(t)
	link := filepath.Join(dir, "link")
	if err := os.Symlink("/nonexistent/1", link); err != nil {
		t.Fatal(err)
	}
	s1, _ := StatusSignature(dir)
	os.Remove(link)
	if err := os.Symlink("/nonexistent/two", link); err != nil {
		t.Fatal(err)
	}
	if s2, _ := StatusSignature(dir); s1 == s2 {
		t.Fatal("signature did not change when a dangling link moved")
	}
}
