// SPDX-License-Identifier: Apache-2.0

// Package checkpoint is the mark: the working tree as the reader last read it,
// and which rows of the diff arrived after it.
package checkpoint

import (
	"slices"

	"github.com/namdang-fdp/why/internal/comments"
	"github.com/namdang-fdp/why/internal/diff"
)

type marked struct {
	text    string
	removed []uint32 // sorted old line numbers already deleted at the mark
}

// Mark is the zero value unset.
type Mark struct {
	files map[string]marked
}

// Start takes a new, empty mark; Add fills it.
func (m *Mark) Start()      { m.files = map[string]marked{} }
func (m *Mark) Clear()      { m.files = nil }
func (m *Mark) Taken() bool { return m.files != nil }

// Add records path (after Start) as it was at the mark. A file deleted by then is recorded
// with empty text, so "absent" keeps meaning "not in the review then".
func (m *Mark) Add(path, text string, removed []uint32) {
	m.files[path] = marked{text, removed}
}

// RemovedLines is every old line number f deletes, ascending.
func RemovedLines(f *diff.File) []uint32 {
	var out []uint32
	for _, l := range f.Lines {
		if l.Kind == diff.Del && l.Old != 0 {
			out = append(out, l.Old)
		}
	}
	return out
}

// FreshRows is one bool per row of f: whether that change arrived after the
// mark. Context rows never are. now is the file's current text.
func FreshRows(f *diff.File, now string, m *Mark) []bool {
	out := make([]bool, len(f.Lines))
	if !m.Taken() {
		return out
	}
	prev, ok := m.files[f.Path()]
	if !ok { // not in the review at the mark, so all of it is new
		for i, l := range f.Lines {
			out[i] = l.Kind != diff.Context
		}
		return out
	}
	seen := map[uint32]bool{} // now lines that were already there at the mark
	for _, n := range comments.LineMap(prev.text, now) {
		seen[n] = true
	}
	for i, l := range f.Lines {
		switch {
		case l.Kind == diff.Add && l.New != 0:
			out[i] = !seen[l.New-1]
		case l.Kind == diff.Del && l.Old != 0:
			_, gone := slices.BinarySearch(prev.removed, l.Old)
			out[i] = !gone
		}
	}
	return out
}
