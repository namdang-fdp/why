// SPDX-License-Identifier: Apache-2.0

// Package review is one repository's review: the diff, both sides of every
// file, their colour, and the mark.
package review

import (
	"errors"
	"hash/fnv"
	"os"
	"path/filepath"
	"strconv"

	"github.com/namdang-fdp/why/internal/checkpoint"
	"github.com/namdang-fdp/why/internal/diff"
	"github.com/namdang-fdp/why/internal/gitx"
	"github.com/namdang-fdp/why/internal/syntax"
)

type side struct {
	text string
	ok   bool
}

type Review struct {
	Dir    string
	Base   string  // left side; "HEAD" by default
	Target *string // right side as a tree; nil is the working tree
	Ignore []string
	NoRepo bool

	files []diff.File
	work  map[string]side // per generation, read on demand
	head  map[string]side
	fresh map[string][]bool
	mark  checkpoint.Mark
	// Colour outlives a generation: an unchanged side is not lexed again.
	// Entries not used during one generation are dropped at the next.
	runs, oldRuns map[string][][][3]uint32
}

func New(dir string, ignore []string) *Review {
	return &Review{Dir: dir, Base: "HEAD", Ignore: ignore}
}

// Regenerate re-diffs. Not a repository is an empty review, not an error.
func (r *Review) Regenerate() error {
	var files []diff.File
	var err error
	if r.Target != nil {
		files, err = gitx.DiffAt(r.Dir, r.Base, *r.Target, r.Ignore)
	} else {
		files, err = gitx.DiffWorking(r.Dir, r.Base, r.Ignore)
	}
	r.NoRepo = errors.Is(err, gitx.ErrNotARepo)
	if r.NoRepo {
		files, err = nil, nil
	}
	if err != nil {
		return err
	}
	r.files = files
	r.work, r.head = map[string]side{}, map[string]side{}
	r.oldRuns, r.runs = r.runs, map[string][][][3]uint32{}
	r.refreshFresh()
	return nil
}

func (r *Review) Files() []diff.File { return r.files }

func (r *Review) Find(path string) *diff.File {
	for i := range r.files {
		if r.files[i].Path() == path {
			return &r.files[i]
		}
	}
	return nil
}

// WorkText is the right side of path: the file on disk, or its blob at Target.
func (r *Review) WorkText(path string) (string, bool) {
	if s, ok := r.work[path]; ok {
		return s.text, s.ok
	}
	var s side
	if f := r.Find(path); f != nil && f.Status != "deleted" {
		if r.Target != nil {
			b, ok := gitx.Show(r.Dir, *r.Target, path)
			s = side{string(b), ok}
		} else if b, err := os.ReadFile(filepath.Join(r.Dir, path)); err == nil {
			s = side{string(b), true}
		}
	}
	r.work[path] = s
	return s.text, s.ok
}

// HeadText is the left side of path at Base, under its old name when renamed.
func (r *Review) HeadText(path string) (string, bool) {
	if s, ok := r.head[path]; ok {
		return s.text, s.ok
	}
	var s side
	if f := r.Find(path); f != nil && f.Status != "added" {
		b, ok := gitx.Show(r.Dir, r.Base, f.OldPath)
		s = side{string(b), ok}
	}
	r.head[path] = s
	return s.text, s.ok
}

// Runs is the colour of one side of path, one entry per line of that side.
func (r *Review) Runs(path string, old bool) [][][3]uint32 {
	text, ok := r.WorkText(path)
	if old {
		text, ok = r.HeadText(path)
	}
	if !ok {
		return nil
	}
	h := fnv.New64a()
	h.Write([]byte(text))
	key := path + "\x00" + strconv.FormatUint(h.Sum64(), 16)
	if runs, ok := r.runs[key]; ok {
		return runs
	}
	runs, ok := r.oldRuns[key]
	if !ok {
		runs = syntax.Lex(path, text)
	}
	r.runs[key] = runs
	return runs
}

// Mark takes the working tree as the reader has now read it.
func (r *Review) Mark() {
	r.mark.Start()
	for i := range r.files {
		f := &r.files[i]
		text, _ := r.WorkText(f.Path())
		r.mark.Add(f.Path(), text, checkpoint.RemovedLines(f))
	}
	r.refreshFresh()
}

func (r *Review) Unmark() {
	r.mark.Clear()
	r.fresh = nil
}

func (r *Review) refreshFresh() {
	r.fresh = nil
	if !r.mark.Taken() {
		return
	}
	r.fresh = map[string][]bool{}
	for i := range r.files {
		f := &r.files[i]
		text, _ := r.WorkText(f.Path())
		r.fresh[f.Path()] = checkpoint.FreshRows(f, text, &r.mark)
	}
}

// Fresh is which rows of path changed since the mark; nil without one.
func (r *Review) Fresh(path string) []bool { return r.fresh[path] }

func (r *Review) FreshCount() int {
	n := 0
	for _, rows := range r.fresh {
		for _, b := range rows {
			if b {
				n++
			}
		}
	}
	return n
}
