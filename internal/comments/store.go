// SPDX-License-Identifier: Apache-2.0

// Package comments keeps the reader's remarks, carries them across edits and
// writes them out for the agent.
package comments

import (
	"bufio"
	"bytes"
	"encoding/json"
	"slices"
	"strings"
)

type State string

const (
	Open  State = "open"
	Sent  State = "sent"
	Stale State = "stale" // the line it was written against has gone
)

// Comment field order is the jsonl field order.
type Comment struct {
	ID      uint32 `json:"id"`
	Line    uint32 `json:"line"`
	State   State  `json:"state"`
	Path    string `json:"path"`
	Removed bool   `json:"removed,omitempty"` // about a deleted line
	Old     uint32 `json:"old,omitempty"`     // the deleted line, 1-based on the base side
	Gone    string `json:"gone,omitempty"`    // its text, to find it again on that side
	Span    uint32 `json:"span,omitempty"`    // written only when > 1
	Posted  bool   `json:"posted,omitempty"`
	Anchor  string `json:"anchor"` // the line's text, for re-finding it
	Body    string `json:"body"`
}

// Store is the zero value ready to use.
type Store struct {
	Dirty  bool
	list   []Comment
	nextID uint32
}

func (s *Store) Items() []Comment { return s.list }

func (s *Store) Clone() *Store {
	next := *s
	next.list = slices.Clone(s.list)
	return &next
}

func (s *Store) Add(path string, line uint32, body, anchor string, removed bool) uint32 {
	if s.nextID == 0 {
		s.nextID = 1
	}
	id := s.nextID
	s.list = append(s.list, Comment{ID: id, Line: line, State: Open, Path: path, Removed: removed, Span: 1, Anchor: anchor, Body: body})
	s.nextID++
	s.Dirty = true
	return id
}

func (s *Store) Find(id uint32) *Comment {
	for i := range s.list {
		if s.list[i].ID == id {
			return &s.list[i]
		}
	}
	return nil
}

func (s *Store) Remove(id uint32) {
	for i := range s.list {
		if s.list[i].ID == id {
			s.list = append(s.list[:i], s.list[i+1:]...)
			s.Dirty = true
			return
		}
	}
}

// MarkSent closes every open comment once a review file holds it. Stale ones
// stay, so the next review asks again.
func (s *Store) MarkSent() {
	for i := range s.list {
		if s.list[i].State == Open {
			s.list[i].State = Sent
			s.Dirty = true
		}
	}
}

// Carry moves the live comments on path from one version of the file to the next.
func (s *Store) Carry(path, fromText, toText string) {
	for i := range s.list {
		c := &s.list[i]
		if c.State == Stale || c.Path != path {
			continue
		}
		from := c.Line
		if from > 0 {
			from--
		}
		if to, ok := CarryLine(fromText, toText, from); ok {
			if to+1 != c.Line {
				c.Line, s.Dirty = to+1, true
			}
		} else {
			c.State, s.Dirty = Stale, true
		}
	}
}

// Reconcile re-finds comments by their anchor text, nearest to where they
// were. With staleOnly it only revives stale ones whose line came back;
// without it, it also marks the ones whose line is nowhere as stale.
func (s *Store) Reconcile(path, text string, staleOnly bool) {
	lines := strings.Split(text, "\n")
	for i := range s.list {
		c := &s.list[i]
		if c.Anchor == "" || c.Path != path || (staleOnly && c.State != Stale) {
			continue
		}
		var found uint32
		for no, l := range lines {
			if strings.TrimRight(l, "\r") != c.Anchor {
				continue
			}
			if n := uint32(no + 1); found == 0 || dist(n, c.Line) < dist(found, c.Line) {
				found = n
			}
		}
		switch {
		case found != 0:
			if found != c.Line || c.State == Stale {
				c.Line, c.State, s.Dirty = found, Open, true
			}
		case !staleOnly && c.State != Stale:
			c.State, s.Dirty = Stale, true
		}
	}
}

func dist(a, b uint32) uint32 {
	if a > b {
		return a - b
	}
	return b - a
}

// Write is jsonl, one comment per line, in store order, so an unchanged store
// writes the same bytes.
func Write(s *Store) []byte {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	for _, c := range s.list {
		if c.Span <= 1 {
			c.Span = 0
		}
		_ = enc.Encode(c) // a struct of strings and numbers cannot fail
	}
	return buf.Bytes()
}

// Read loads what Write wrote. A line that will not parse is skipped: one bad
// row must not cost every other note.
func Read(data []byte) *Store {
	s := &Store{}
	sc := bufio.NewScanner(bytes.NewReader(data))
	sc.Buffer(nil, 16<<20)
	for sc.Scan() {
		var c Comment
		if json.Unmarshal(sc.Bytes(), &c) != nil || c.Path == "" {
			continue
		}
		if c.State == "" {
			c.State = Open
		}
		c.Span = max(c.Span, 1)
		s.list = append(s.list, c)
		if c.ID >= s.nextID {
			s.nextID = c.ID + 1
		}
	}
	return s
}
