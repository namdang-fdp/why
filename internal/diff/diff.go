// SPDX-License-Identifier: Apache-2.0

// Package diff parses `git diff` output into files, hunks and numbered lines.
package diff

import (
	"errors"
	"strconv"
	"strings"
)

type LineKind string

const (
	Context LineKind = "context"
	Add     LineKind = "add"
	Del     LineKind = "del"
)

// Line is one row of a hunk. Old is 0 on an added line, New is 0 on a removed one.
type Line struct {
	Kind     LineKind
	Old, New uint32
	Text     string
}

// Hunk spans Lines[Lo:Hi] of its file.
type Hunk struct {
	Lo, Hi             int
	OldStart, OldCount uint32
	NewStart, NewCount uint32
	Section            string
}

type File struct {
	OldPath, NewPath string
	Status           string // modified | added | deleted | renamed | binary
	OldBlob, NewBlob string // abbreviated ids from the `index` line, empty when absent
	Added, Removed   uint32
	Lines            []Line
	Hunks            []Hunk
}

// Path is the name the file goes by in the review: the old one once it is deleted.
func (f *File) Path() string {
	if f.Status == "deleted" {
		return f.OldPath
	}
	return f.NewPath
}

var ErrHunkHeader = errors.New("malformed hunk header")

// Parse reads unified diff text. Strings point into text, except a path git quoted.
func Parse(text string) ([]File, error) {
	var files []File
	var cur *File
	inHunk := false
	var oldNo, newNo uint32

	for len(text) > 0 {
		line := text
		if nl := strings.IndexByte(text, '\n'); nl >= 0 {
			line, text = text[:nl], text[nl+1:]
		} else {
			text = ""
		}
		line = strings.TrimRight(line, "\r")

		if rest, ok := strings.CutPrefix(line, "diff --git "); ok {
			files = append(files, File{Status: "modified"})
			cur = &files[len(files)-1]
			inHunk = false
			// Both halves are the same name; a rename's own lines override this.
			if i := len(rest) / 2; i > 0 && rest[i] == ' ' {
				cur.OldPath, cur.NewPath = stripPrefix(unquote(rest[:i])), stripPrefix(unquote(rest[i+1:]))
			}
			continue
		}
		if cur == nil {
			continue
		}
		switch {
		case strings.HasPrefix(line, "--- ") && !inHunk:
			// git ends the name with a tab when it contains a space
			if arg := strings.TrimRight(line[4:], "\t"); arg == "/dev/null" {
				cur.Status = "added"
			} else {
				cur.OldPath = stripPrefix(unquote(arg))
			}
		case strings.HasPrefix(line, "+++ ") && !inHunk:
			if arg := strings.TrimRight(line[4:], "\t"); arg == "/dev/null" {
				cur.Status = "deleted"
			} else {
				cur.NewPath = stripPrefix(unquote(arg))
			}
		case strings.HasPrefix(line, "index ") && !inHunk:
			if a, b, ok := strings.Cut(line[6:], ".."); ok {
				b, _, _ = strings.Cut(b, " ")
				cur.OldBlob, cur.NewBlob = a, b
			}
		case strings.HasPrefix(line, "Binary files "):
			cur.Status = "binary"
		case strings.HasPrefix(line, "rename from "):
			cur.OldPath, cur.Status = unquote(line[len("rename from "):]), "renamed"
		case strings.HasPrefix(line, "rename to "):
			cur.NewPath, cur.Status = unquote(line[len("rename to "):]), "renamed"
		case strings.HasPrefix(line, "@@"):
			h, err := parseHunkHeader(line)
			if err != nil {
				return nil, err
			}
			h.Lo, h.Hi = len(cur.Lines), len(cur.Lines)
			cur.Hunks = append(cur.Hunks, h)
			oldNo, newNo, inHunk = h.OldStart, h.NewStart, true
		case inHunk:
			if line == "" {
				line = " "
			}
			var l Line
			switch line[0] {
			case ' ':
				l = Line{Context, oldNo, newNo, line[1:]}
				oldNo++
				newNo++
			case '+':
				l = Line{Add, 0, newNo, line[1:]}
				newNo++
				cur.Added++
			case '-':
				l = Line{Del, oldNo, 0, line[1:]}
				oldNo++
				cur.Removed++
			case '\\': // "\ No newline at end of file"
				continue
			default:
				inHunk = false
				continue
			}
			cur.Lines = append(cur.Lines, l)
			cur.Hunks[len(cur.Hunks)-1].Hi = len(cur.Lines)
		}
	}
	for i := range files {
		if files[i].Status == "binary" {
			files[i].Lines, files[i].Hunks = nil, nil
		}
	}
	return files, nil
}

// unquote decodes a name git wrote as a C string, whose escapes Go shares.
func unquote(p string) string {
	if strings.HasPrefix(p, `"`) {
		if s, err := strconv.Unquote(p); err == nil {
			return s
		}
	}
	return p
}

func stripPrefix(p string) string {
	if strings.HasPrefix(p, "a/") || strings.HasPrefix(p, "b/") {
		return p[2:]
	}
	return p
}

func parseHunkHeader(line string) (Hunk, error) {
	if !strings.HasPrefix(line, "@@ -") {
		return Hunk{}, ErrHunkHeader
	}
	end := strings.Index(line, " @@")
	if end < 0 {
		return Hunk{}, ErrHunkHeader
	}
	ranges := strings.Fields(line[4:end])
	if len(ranges) != 2 || !strings.HasPrefix(ranges[1], "+") {
		return Hunk{}, ErrHunkHeader
	}
	os, oc, err1 := parseRange(ranges[0])
	ns, nc, err2 := parseRange(ranges[1][1:])
	if err1 != nil || err2 != nil {
		return Hunk{}, ErrHunkHeader
	}
	return Hunk{OldStart: os, OldCount: oc, NewStart: ns, NewCount: nc, Section: strings.Trim(line[end+3:], " ")}, nil
}

func parseRange(s string) (start, count uint32, err error) {
	a, b, ok := strings.Cut(s, ",")
	if !ok {
		b = "1"
	}
	x, err := strconv.ParseUint(a, 10, 32)
	if err != nil {
		return 0, 0, err
	}
	y, err := strconv.ParseUint(b, 10, 32)
	return uint32(x), uint32(y), err
}
