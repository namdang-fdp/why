// SPDX-License-Identifier: Apache-2.0

// Package risk asks whether a change quietly weakened a test: a deleted test,
// an added skip, fewer assertions. A comparison of the diff's two sides, not
// an analysis; it would rather miss a case than cry wolf.
package risk

import (
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	"github.com/namdang-fdp/why/internal/diff"
	"github.com/namdang-fdp/why/internal/gitx"
)

type Risk struct {
	Removed, Skipped, FewerAsserts uint32
	FileDeleted                    bool // a deleted file that declared tests
}

func (r Risk) Any() bool {
	return r.Removed > 0 || r.Skipped > 0 || r.FewerAsserts > 0 || r.FileDeleted
}

// Certain is precise enough to fail on; fewer assertions is only suggestive.
func (r Risk) Certain() bool { return r.Removed > 0 || r.Skipped > 0 || r.FileDeleted }

func (r *Risk) add(o Risk) {
	r.Removed += o.Removed
	r.Skipped += o.Skipped
	r.FewerAsserts += o.FewerAsserts
	r.FileDeleted = r.FileDeleted || o.FileDeleted
}

// insideString: whether byte at sits inside "…" or `…` on this line, so code
// that talks about test vocabulary is not counted as using it.
func insideString(line string, at int) bool {
	quotes, ticks := 0, 0
	for i := 0; i < at && i < len(line); i++ {
		switch line[i] {
		case '\\':
			i++
		case '"':
			quotes++
		case '`':
			ticks++
		}
	}
	return quotes%2 == 1 || ticks%2 == 1
}

func count(line string, words []string, first bool) uint32 {
	var n uint32
	for _, w := range words {
		for at := 0; ; {
			i := strings.Index(line[at:], w)
			if i < 0 {
				break
			}
			if !insideString(line, at+i) {
				if first {
					return 1
				}
				n++
			}
			at += i + len(w)
		}
	}
	return n
}

func sub(a, b uint32) uint32 {
	if a > b {
		return a - b
	}
	return 0
}

// scan is one file's risk, and which rows say so (removed declarations, added skips).
func scan(f *diff.File, lang *Lang) (Risk, []bool) {
	rows := make([]bool, len(f.Lines))
	var declGone, declNew, assertGone, assertNew, skipGone, skipNew uint32
	for i, l := range f.Lines {
		switch l.Kind {
		case diff.Del:
			d := count(l.Text, lang.TestDecl, true)
			declGone += d
			skipGone += count(l.Text, lang.SkipNames, true)
			assertGone += count(l.Text, lang.AssertNames, false)
			rows[i] = d > 0
		case diff.Add:
			declNew += count(l.Text, lang.TestDecl, true)
			s := count(l.Text, lang.SkipNames, true)
			skipNew += s
			assertNew += count(l.Text, lang.AssertNames, false)
			rows[i] = s > 0
		}
	}
	r := Risk{Removed: sub(declGone, declNew), Skipped: sub(skipNew, skipGone), FewerAsserts: sub(assertGone, assertNew)}
	if f.Status == "deleted" && declGone > 0 {
		r.FileDeleted, r.Removed = true, declGone
	}
	return r, rows
}

const maxPlaces = 8

type place struct {
	line  uint32
	added bool
	text  string
}

type finding struct {
	path   string
	risk   Risk
	places []place
	more   int
}

// Run diffs dir (base against the working tree, or against target), prints the
// report and returns the exit code: 1 when a test was certainly weakened (or
// anything was, with strict) or the diff could not be read.
func Run(w io.Writer, dir, base string, target *string, ignore []string, strict bool) int {
	var files []diff.File
	var err error
	if target != nil {
		files, err = gitx.DiffAt(dir, base, *target, ignore)
	} else {
		files, err = gitx.DiffWorking(dir, base, ignore)
	}
	if errors.Is(err, gitx.ErrNotARepo) {
		fmt.Fprintln(w, "why: not a git repository")
		return 1
	} else if err != nil {
		fmt.Fprintln(w, "why: could not read the diff")
		return 1
	}

	var found []finding
	code := 0
	for i := range files {
		f := &files[i]
		lang := ForPath(f.Path())
		if lang == nil {
			continue
		}
		r, rows := scan(f, lang)
		if !r.Any() {
			continue
		}
		if r.Certain() || strict {
			code = 1
		}
		fd := finding{path: f.Path(), risk: r}
		for j, hit := range rows {
			if !hit {
				continue
			}
			if len(fd.places) == maxPlaces {
				fd.more++
				continue
			}
			l := f.Lines[j]
			no := l.Old
			if l.Kind == diff.Add {
				no = l.New
			}
			fd.places = append(fd.places, place{no, l.Kind == diff.Add, strings.Trim(l.Text, " \t")})
		}
		found = append(found, fd)
	}
	draw(w, found)
	return code
}

// draw keeps lgtm's layout: the GUI finds file blocks by the path after one space.
func draw(w io.Writer, found []finding) {
	fmt.Fprint(w, "\n")
	if len(found) == 0 {
		fmt.Fprint(w, " nothing weakened: the tests check as much as they did\n\n")
		return
	}
	noW := 0
	for _, f := range found {
		for _, p := range f.places {
			noW = max(noW, len(strconv.Itoa(int(p.line))))
		}
	}
	var total Risk
	for _, f := range found {
		total.add(f.risk)
		fmt.Fprintf(w, " %s  %s\n", f.path, summary(f.risk))
		for _, p := range f.places {
			sign := "-"
			if p.added {
				sign = "+"
			}
			fmt.Fprintf(w, "   %*d  %s %s\n", noW, p.line, sign, p.text)
		}
		if f.more > 0 {
			fmt.Fprintf(w, "%s%d more like these\n", strings.Repeat(" ", 1+2+noW+2+2), f.more)
		}
		fmt.Fprint(w, "\n")
	}
	if len(found) == 1 {
		fmt.Fprint(w, " 1 file checks less than it did")
	} else {
		fmt.Fprintf(w, " %d files check less than they did", len(found))
	}
	fmt.Fprintf(w, ": %s\n\n", summary(total))
}

func plural(n uint32, one, many string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, one)
	}
	return fmt.Sprintf("%d %s", n, many)
}

func summary(r Risk) string {
	var parts []string
	if r.Removed > 0 {
		parts = append(parts, plural(r.Removed, "test removed", "tests removed"))
	}
	if r.Skipped > 0 {
		parts = append(parts, plural(r.Skipped, "skip added", "skips added"))
	}
	if r.FewerAsserts > 0 {
		parts = append(parts, plural(r.FewerAsserts, "fewer assertion", "fewer assertions"))
	}
	if len(parts) == 0 && r.FileDeleted {
		return "the file it tested is gone"
	}
	return strings.Join(parts, ", ")
}
