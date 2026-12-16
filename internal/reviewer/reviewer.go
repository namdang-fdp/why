// SPDX-License-Identifier: Apache-2.0

// Package reviewer is `why __review`: one repository's review over stdin and
// stdout, one JSON object per line, until stdin closes.
package reviewer

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/namdang-fdp/why/internal/comments"
	"github.com/namdang-fdp/why/internal/config"
	"github.com/namdang-fdp/why/internal/diff"
	"github.com/namdang-fdp/why/internal/gitx"
	"github.com/namdang-fdp/why/internal/review"
	"github.com/namdang-fdp/why/internal/wire"
)

const (
	stateDir  = ".why"
	notesFile = stateDir + "/comments.jsonl"
	// shortcut: git status polling, no inotify; up to ~2 ticks from a write to
	// the GUI. Add fsnotify if that is ever felt.
	tick = 200 * time.Millisecond
	// A line longer than this is dropped, not fatal.
	maxLine = 1 << 20
)

var (
	errEmpty         = errors.New("nothing to say")
	errNoFile        = errors.New("that file is no longer in the review")
	errNoLine        = errors.New("that line is no longer in the diff")
	errNothingToSend = errors.New("no comments to send")
)

type session struct {
	dir    string
	cfg    config.Config
	rv     *review.Review
	notes  *comments.Store
	out    *bufio.Writer
	open   string
	diffed bool
}

// Run serves the working tree against HEAD until in closes, and returns the exit code.
// version is the core's own, sent in the hello.
func Run(dir string, cfg config.Config, version string, in io.Reader, out io.Writer) int {
	return RunScoped(dir, cfg, version, "", "", in, out)
}

// RunScoped is Run with the GUI's scope: base alone is the working tree
// against base, base and target are two trees.
func RunScoped(dir string, cfg config.Config, version, base, target string, in io.Reader, out io.Writer) int {
	abs, err := filepath.Abs(dir)
	if err == nil {
		dir = abs
	}
	s := &session{dir: dir, cfg: cfg, rv: review.New(dir, cfg.Ignore), out: bufio.NewWriterSize(out, 64<<10)}
	if base != "" {
		s.rv.Base = base
	}
	if target != "" {
		s.rv.Target = &target
	}
	s.notes = &comments.Store{}
	if b, err := os.ReadFile(filepath.Join(dir, notesFile)); err == nil {
		s.notes = comments.Read(b)
	}

	// First, and flushed at once, so the app can check it without waiting for the diff.
	wire.Write(s.out, wire.Hello{Type: "hello", Protocol: wire.Protocol, Version: version})
	s.out.Flush()

	lines := make(chan []byte, 64)
	go readLines(in, lines)

	// Before the first diff, so a change made while it runs is not missed.
	lastSig, _ := gitx.StatusSignature(dir)
	s.refresh()
	s.sendReview()
	s.out.Flush()

	t := time.NewTicker(tick)
	defer t.Stop()
	pending := false
	for {
		select {
		case line, ok := <-lines:
			if !ok {
				return 0
			}
			s.handle(line)
		case <-t.C:
			if s.rv.Target != nil {
				continue // two trees do not move
			}
			// Debounce: refresh once the tree has been quiet for a tick, so a
			// burst of agent writes is one re-diff, not a torn one.
			sig, err := gitx.StatusSignature(dir)
			if err != nil {
				continue
			}
			if sig != lastSig {
				lastSig, pending = sig, true
				continue
			}
			if !pending {
				continue
			}
			pending = false
			s.refresh()
			s.sendReview()
		}
		s.out.Flush()
	}
}

func readLines(in io.Reader, lines chan<- []byte) {
	defer close(lines)
	r := bufio.NewReaderSize(in, 64<<10)
	for {
		line, err := r.ReadBytes('\n')
		if len(line) > 0 && len(line) <= maxLine {
			lines <- line
		}
		if err != nil {
			return
		}
	}
}

func (s *session) handle(line []byte) {
	msg, err := wire.Parse(line)
	if err != nil {
		return
	}
	switch msg.Type {
	case "review":
		s.sendReview()
	case "mark":
		s.rv.Mark()
		s.sendFresh()
	case "unmark":
		s.rv.Unmark()
		s.sendFresh()
	case "open":
		s.open = msg.Path
		s.sendFile()
		s.sendFresh()
	case "comment":
		id, err := s.comment(msg.Path, msg.New, msg.Old, msg.Text)
		if err != nil {
			why := err.Error()
			if err != errEmpty && err != errNoFile && err != errNoLine {
				why = "the comment could not be saved"
			}
			wire.Write(s.out, wire.Noted{Type: "noted", Why: why})
			return
		}
		if msg.Pane != "" {
			wire.Write(s.out, wire.Said{Type: "said", ID: id, Line: s.say(id)})
		} else {
			wire.Write(s.out, wire.Noted{Type: "noted", OK: true, ID: id})
		}
		s.sendReview()
	case "uncomment":
		s.notes.Remove(*msg.ID)
		s.save()
		s.sendReview()
	case "submit":
		w := wire.Written{Type: "written"}
		if path, count, err := s.submit(); err == nil {
			w.OK, w.Path, w.Count = true, path, count
			w.Line = strings.NewReplacer("{path}", path, "{count}", strconv.Itoa(count), "{s}", plural(count)).Replace(s.cfg.SubmitReview)
		} else if err == errNothingToSend {
			w.Why = err.Error()
		} else {
			w.Why = "the review could not be written"
		}
		wire.Write(s.out, w)
		s.sendReview()
	}
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

// refresh re-diffs and carries every comment from each file's previous text
// to its new one.
func (s *session) refresh() {
	before := map[string]string{}
	for _, c := range s.notes.Items() {
		if _, ok := before[c.Path]; !ok && s.diffed {
			before[c.Path], _ = s.rv.WorkText(c.Path)
		} else if !ok {
			before[c.Path] = ""
		}
	}
	if s.rv.Regenerate() != nil {
		return
	}
	for path, was := range before {
		now, ok := s.rv.WorkText(path)
		if !ok {
			continue
		}
		if s.diffed {
			s.notes.Carry(path, was, now)
			s.notes.Reconcile(path, now, true)
		} else {
			s.notes.Reconcile(path, now, false)
		}
	}
	s.diffed = true
	if s.notes.Dirty {
		s.save()
	}
}

// comment puts a remark on line new of path, or on removed line old when new
// is 0: there it lands on the hunk's first surviving line, marked removed.
func (s *session) comment(path string, newNo, oldNo uint32, body string) (uint32, error) {
	if strings.TrimSpace(body) == "" {
		return 0, errEmpty
	}
	f := s.rv.Find(path)
	if f == nil {
		return 0, errNoFile
	}
	line := newNo
	if line == 0 {
		h := hunkOfRemoved(f, oldNo)
		if h == nil {
			return 0, errNoLine
		}
		line = h.NewStart
		for _, l := range f.Lines[h.Lo:h.Hi] {
			if l.New != 0 {
				line = l.New
				break
			}
		}
	}
	anchor := ""
	for _, l := range f.Lines {
		if l.New == line {
			anchor = l.Text
			break
		}
	}
	id := s.notes.Add(path, line, body, anchor, newNo == 0)
	s.save()
	return id, nil
}

func hunkOfRemoved(f *diff.File, oldNo uint32) *diff.Hunk {
	for i, l := range f.Lines {
		if l.Kind != diff.Del || l.Old != oldNo {
			continue
		}
		for j := range f.Hunks {
			if i >= f.Hunks[j].Lo && i < f.Hunks[j].Hi {
				return &f.Hunks[j]
			}
		}
	}
	return nil
}

// say marks a comment sent and is the one line that tells the agent about it.
func (s *session) say(id uint32) string {
	c := s.notes.Find(id)
	c.State = comments.Sent
	s.notes.Dirty = true
	s.save()
	body := strings.NewReplacer("\r", " ", "\n", " ").Replace(strings.TrimSpace(c.Body))
	return fmt.Sprintf("%s:%d - %s", c.Path, c.Line, body)
}

func (s *session) submit() (string, int, error) {
	if s.notes.OpenCount() == 0 {
		return "", 0, errNothingToSend
	}
	n := 1
	for ; ; n++ {
		if _, err := os.Stat(filepath.Join(s.dir, stateDir, fmt.Sprintf("review-%d.md", n))); err != nil {
			break
		}
	}
	rel := fmt.Sprintf("%s/review-%d.md", stateDir, n)
	md, count := comments.Render(s.notes, n)
	if err := s.writeState(rel, md); err != nil {
		return "", 0, err
	}
	s.notes.MarkSent()
	s.save()
	return rel, count, nil
}

func (s *session) save() {
	if s.writeState(notesFile, comments.Write(s.notes)) == nil {
		s.notes.Dirty = false
	}
}

// writeState writes under .why/, creating it with a .gitignore of its own the
// first time, so the repository never shows it as untracked.
func (s *session) writeState(rel string, data []byte) error {
	dir := filepath.Join(s.dir, stateDir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	ignore := filepath.Join(dir, ".gitignore")
	if _, err := os.Stat(ignore); err != nil {
		_ = os.WriteFile(ignore, []byte("*\n"), 0o644) // best effort: only keeps state out of git status
	}
	tmp := filepath.Join(s.dir, rel+".tmp")
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(s.dir, rel))
}

func (s *session) sendReview() {
	entries := make([]wire.FileEntry, 0, len(s.rv.Files()))
	for _, f := range s.rv.Files() {
		var n uint32
		for _, c := range s.notes.Items() {
			if c.State != comments.Sent && c.Path == f.Path() {
				n++
			}
		}
		entries = append(entries, wire.FileEntry{Path: f.Path(), Status: f.Status, Added: f.Added, Removed: f.Removed, Comments: n})
	}
	wire.Write(s.out, wire.Files{Type: "files", Repo: s.dir, Files: entries})
	if s.open != "" {
		s.sendFile()
	}
	s.sendFresh()
}

func (s *session) sendFile() {
	f := s.rv.Find(s.open)
	if f == nil {
		return
	}
	var workRuns, headRuns [][][3]uint32
	lines := make([]wire.Line, len(f.Lines))
	for i, l := range f.Lines {
		lines[i] = wire.Line{Kind: string(l.Kind), Old: l.Old, New: l.New, Text: l.Text, Runs: [][3]uint32{}}
		runs, no := workRuns, l.New
		if l.Kind == diff.Del {
			if headRuns == nil {
				headRuns = s.rv.Runs(f.Path(), true)
			}
			runs, no = headRuns, l.Old
		} else if workRuns == nil {
			workRuns = s.rv.Runs(f.Path(), false)
			runs = workRuns
		}
		if no == 0 || int(no) > len(runs) {
			continue
		}
		for _, r := range runs[no-1] {
			if end := min(r[0]+r[1], uint32(len(l.Text))); end > r[0] {
				lines[i].Runs = append(lines[i].Runs, [3]uint32{r[0], end - r[0], r[2]})
			}
		}
	}
	hunks := make([]wire.HunkHead, len(f.Hunks))
	for i, h := range f.Hunks {
		hunks[i] = wire.HunkHead{At: uint32(h.Lo), Section: h.Section}
	}
	notes := []wire.Note{}
	for _, c := range s.notes.Items() {
		if c.Path == f.Path() {
			notes = append(notes, wire.Note{ID: c.ID, Line: c.Line, Body: c.Body, State: string(c.State), Removed: c.Removed})
		}
	}
	wire.Write(s.out, wire.FileView{Type: "file", Path: f.Path(), Status: f.Status, Lines: lines, Hunks: hunks, Notes: notes})
}

// sendFresh is empty without a mark, so the page drops what it showed.
func (s *session) sendFresh() {
	fr := wire.Fresh{Type: "fresh", Total: s.rv.FreshCount(), Files: map[string]uint32{}, Path: s.open, Rows: []int{}}
	for _, f := range s.rv.Files() {
		rows := s.rv.Fresh(f.Path())
		var n uint32
		for i, b := range rows {
			if !b {
				continue
			}
			n++
			if f.Path() == s.open {
				fr.Rows = append(fr.Rows, i)
			}
		}
		if n > 0 {
			fr.Files[f.Path()] = n
		}
	}
	wire.Write(s.out, fr)
}
