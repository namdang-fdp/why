// SPDX-License-Identifier: Apache-2.0

package checkpoint

import (
	"testing"

	"github.com/namdang-fdp/why/internal/diff"
)

// file builds a diff.File from rows like "+x", "-y", " z".
func file(rows ...string) *diff.File {
	f := &diff.File{NewPath: "f"}
	var old, nw uint32
	for _, r := range rows {
		l := diff.Line{Text: r[1:]}
		switch r[0] {
		case '+':
			nw++
			l.Kind, l.New = diff.Add, nw
		case '-':
			old++
			l.Kind, l.Old = diff.Del, old
		default:
			old++
			nw++
			l.Kind, l.Old, l.New = diff.Context, old, nw
		}
		f.Lines = append(f.Lines, l)
	}
	return f
}

func TestFreshFileNewSinceMark(t *testing.T) {
	m := &Mark{}
	m.Start()
	got := FreshRows(file(" a", "+b", "-c"), "a\nb\n", m)
	if want := []bool{false, true, true}; !eq(got, want) {
		t.Fatalf("%v", got)
	}
}

func TestFreshOnlyNewEdit(t *testing.T) {
	m := &Mark{}
	m.Start()
	// Marked after the first edit added "b".
	m.Add("f", "a\nb\nc\n", nil)
	// Then "x" arrived.
	f := file(" a", "+b", "+x", " c")
	got := FreshRows(f, "a\nb\nx\nc\n", m)
	if want := []bool{false, false, true, false}; !eq(got, want) {
		t.Fatalf("%v", got)
	}
}

func TestFreshRemovalSinceMark(t *testing.T) {
	m := &Mark{}
	m.Start()
	f0 := file(" a", "-b", " c", " d")
	m.Add("f", "a\nc\nd\n", RemovedLines(f0))
	f1 := file(" a", "-b", " c", "-d")
	got := FreshRows(f1, "a\nc\n", m)
	if want := []bool{false, false, false, true}; !eq(got, want) {
		t.Fatalf("%v", got)
	}
}

func TestContextNeverFresh(t *testing.T) {
	m := &Mark{}
	m.Start()
	m.Add("f", "", nil)
	for i, b := range FreshRows(file(" a", " b"), "zzz\na\nb\n", m) {
		if b {
			t.Fatalf("context row %d fresh", i)
		}
	}
}

func TestNoMarkNothingFresh(t *testing.T) {
	var m Mark
	if m.Taken() {
		t.Fatal("zero mark is taken")
	}
	m.Start()
	m.Add("f", "", nil)
	m.Clear()
	if m.Taken() {
		t.Fatal("cleared mark still taken")
	}
}

func eq(a, b []bool) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
