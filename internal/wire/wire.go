// SPDX-License-Identifier: Apache-2.0

// Package wire is what `why __review` reads and writes: one JSON object per line.
package wire

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
)

type Inbound struct {
	Type string  `json:"type"`
	Path string  `json:"path"`
	Text string  `json:"text"`
	Pane string  `json:"pane"`
	New  uint32  `json:"new"`
	Old  uint32  `json:"old"`
	ID   *uint32 `json:"id"`
	Hold bool    `json:"hold"`
}

var ErrMalformed = errors.New("malformed message")

// Parse reads one inbound line. Fields a type needs must be present; types
// this backend does not serve parse fine and are ignored by the caller.
func Parse(line []byte) (Inbound, error) {
	var m struct {
		Inbound
		Path *string `json:"path"`
		Text *string `json:"text"`
	}
	if err := json.Unmarshal(line, &m); err != nil || m.Type == "" {
		return Inbound{}, ErrMalformed
	}
	in := m.Inbound
	if m.Path != nil {
		in.Path = *m.Path
	}
	if m.Text != nil {
		in.Text = *m.Text
	}
	switch {
	case m.Type == "open" && m.Path == nil,
		m.Type == "comment" && (m.Path == nil || m.Text == nil),
		m.Type == "uncomment" && m.ID == nil:
		return Inbound{}, ErrMalformed
	}
	return in, nil
}

// Outbound messages. Every field is always written, and slices are never null.

// Protocol is the version of this wire format. Bump it on any change an older
// app would misread; the app refuses a core that speaks another one.
const Protocol = 2

// Hello is the first line the core writes, before anything else.
type Hello struct {
	Type     string `json:"type"`
	Protocol int    `json:"protocol"`
	Version  string `json:"version"`
}

type FileEntry struct {
	Path     string `json:"path"`
	Status   string `json:"status"`
	Added    uint32 `json:"added"`
	Removed  uint32 `json:"removed"`
	Comments uint32 `json:"comments"`
}

type Files struct {
	Type  string      `json:"type"`
	Repo  string      `json:"repo"`
	Files []FileEntry `json:"files"`
}

type Line struct {
	Kind string      `json:"kind"`
	Old  uint32      `json:"old"`
	New  uint32      `json:"new"`
	Text string      `json:"text"`
	Runs [][3]uint32 `json:"runs"`
}

type HunkHead struct {
	At      uint32 `json:"at"`
	Section string `json:"section"`
}

type Note struct {
	ID      uint32 `json:"id"`
	Line    uint32 `json:"line"`
	Body    string `json:"body"`
	State   string `json:"state"`
	Removed bool   `json:"removed"`
}

type FileView struct {
	Type   string     `json:"type"`
	Path   string     `json:"path"`
	Status string     `json:"status"`
	Lines  []Line     `json:"lines"`
	Hunks  []HunkHead `json:"hunks"`
	Notes  []Note     `json:"notes"`
}

// Fresh is what changed since the mark: a count per file and the rows of the open one.
type Fresh struct {
	Type  string            `json:"type"`
	Total int               `json:"total"`
	Files map[string]uint32 `json:"files"`
	Path  string            `json:"path"`
	Rows  []int             `json:"rows"`
}

type Noted struct {
	Type      string `json:"type"`
	OK        bool   `json:"ok"`
	ID        uint32 `json:"id"`
	Why       string `json:"why"`
	Operation string `json:"op,omitempty"`
}

type Said struct {
	Type string `json:"type"`
	ID   uint32 `json:"id"`
	Line string `json:"line"`
}

type Written struct {
	Type  string `json:"type"`
	OK    bool   `json:"ok"`
	Line  string `json:"line"`
	Path  string `json:"path"`
	Count int    `json:"count"`
	Why   string `json:"why"`
}

// Error is why there is no review to show. It stands in for files, once per
// distinct failure; the next files means the failure is over.
type Error struct {
	Type    string `json:"type"`
	Message string `json:"message"`
}

// Write encodes v as one line, without HTML escaping.
func Write(w io.Writer, v any) error {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return err
	}
	_, err := w.Write(b.Bytes())
	return err
}
