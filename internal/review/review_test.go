// SPDX-License-Identifier: Apache-2.0

package review

import (
	"errors"
	"testing"

	"github.com/namdang-fdp/why/internal/gitx"
	"github.com/namdang-fdp/why/internal/testrepo"
)

func TestReviewModifiedFile(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "m.go", "package m\n\nvar a = 1\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "m.go", "package m\n\nvar a = 2\n")
	r := New(dir, nil)
	if err := r.Regenerate(); err != nil {
		t.Fatal(err)
	}
	if len(r.Files()) != 1 || r.Find("m.go") == nil {
		t.Fatalf("%+v", r.Files())
	}
	if runs := r.Runs("m.go", false); len(runs) != 3 || len(runs[0]) == 0 {
		t.Fatalf("work runs %v", runs)
	}
	if head, ok := r.HeadText("m.go"); !ok || head != "package m\n\nvar a = 1\n" {
		t.Fatalf("head %q", head)
	}
}

func TestReviewTarget(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.txt", "1\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "2\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "on disk\n")
	r := New(dir, nil)
	r.Base = "HEAD~1"
	target := "HEAD"
	r.Target = &target
	if err := r.Regenerate(); err != nil {
		t.Fatal(err)
	}
	if w, _ := r.WorkText("a.txt"); w != "2\n" {
		t.Fatalf("work = %q", w)
	}
}

func TestReviewNotARepo(t *testing.T) {
	r := New(t.TempDir(), nil)
	if err := r.Regenerate(); !errors.Is(err, gitx.ErrNotARepo) {
		t.Fatalf("%v", err)
	}
}

func TestRenamedHeadUsesOldPath(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "old.txt", "a\nb\nc\nd\n")
	testrepo.Commit(t, dir)
	testrepo.Git(t, dir, "mv", "old.txt", "new.txt")
	testrepo.Write(t, dir, "new.txt", "a\nb\nc\nd\ne\n")
	r := New(dir, nil)
	if err := r.Regenerate(); err != nil {
		t.Fatal(err)
	}
	if h, ok := r.HeadText("new.txt"); !ok || h != "a\nb\nc\nd\n" {
		t.Fatalf("%+v head %q", r.Files(), h)
	}
}

func TestMarkThenEdit(t *testing.T) {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.txt", "1\n2\n3\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.txt", "1\nx\n3\n")
	r := New(dir, nil)
	if err := r.Regenerate(); err != nil {
		t.Fatal(err)
	}
	r.Mark()
	if r.FreshCount() != 0 {
		t.Fatalf("fresh right after mark: %d", r.FreshCount())
	}
	testrepo.Write(t, dir, "a.txt", "1\nx\n3\nnew\n")
	if err := r.Regenerate(); err != nil {
		t.Fatal(err)
	}
	if r.FreshCount() != 1 || len(r.Fresh("a.txt")) != len(r.Find("a.txt").Lines) {
		t.Fatalf("fresh = %d %v", r.FreshCount(), r.Fresh("a.txt"))
	}
	r.Unmark()
	if r.FreshCount() != 0 {
		t.Fatal("unmark left fresh rows")
	}
}
