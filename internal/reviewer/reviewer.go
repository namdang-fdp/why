// SPDX-License-Identifier: Apache-2.0

// Package reviewer is `why __review`: one repository's review over stdin and
// stdout, one JSON object per line, until stdin closes.
package reviewer

import (
	"bufio"
	"bytes"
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
	// A failed diff is tried again this often: what mends it, such as a ref
	// that now exists, need not show in git status.
	retry = time.Second
	// A line longer than this is dropped, not fatal.
	maxLine = 1 << 20
)

var (
	errEmpty         = errors.New("nothing to say")
	errNoFile        = errors.New("that file is no longer in the review")
	errNoLine        = errors.New("that line is no longer in the diff")
	errNothingToSend = errors.New("no comments to send")
	errTwoTrees      = errors.New("comments on two trees stay in the app")
)

type session struct {
	dir    string
	cfg    config.Config
	rv     *review.Review
	notes  *comments.Store
	out    *bufio.Writer
	open   string
	diffed bool
	// failed is why there is no current diff, "" when there is one, and told
	// the failure the app last heard of.
	failed, told string
	// held is the review file written without marking its comments sent, and
	// heldIDs the open comments in it: they turn sent on a "copied" for it.
	held    string
	heldIDs []uint32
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
	// The store belongs to the working tree: two trees would mark its comments stale.
	if b, err := os.ReadFile(filepath.Join(dir, notesFile)); err == nil && target == "" {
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
	tried := time.Now()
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
			again := s.failed != "" && time.Since(tried) >= retry
			if s.rv.Target == nil { // two trees do not move
				// Debounce: refresh once the tree has been quiet for a tick, so a
				// burst of agent writes is one re-diff, not a torn one.
				sig, err := gitx.StatusSignature(dir)
				if err != nil {
					s.fail(err)
					s.sendReview()
					s.out.Flush()
					continue
				}
				if sig != lastSig {
					lastSig, pending = sig, true
					continue
				}
			}
			if !pending && !again {
				continue
			}
			pending = false
			s.refresh()
			tried = time.Now()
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
		s.told = "" // asked for, so a failure is worth repeating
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
		id, said, err := s.comment(msg.Path, msg.New, msg.Old, msg.Text, msg.Pane != "")
		if err != nil {
			wire.Write(s.out, wire.Noted{Type: "noted", Why: err.Error()})
			return
		}
		if msg.Pane != "" {
			wire.Write(s.out, wire.Said{Type: "said", ID: id, Line: said})
		} else {
			wire.Write(s.out, wire.Noted{Type: "noted", OK: true, ID: id})
		}
		s.sendReview()
	case "uncomment":
		w := wire.Noted{Type: "noted", Operation: "uncomment"}
		if s.notes.Find(*msg.ID) != nil {
			next := s.notes.Clone()
			next.Remove(*msg.ID)
			if err := s.save(next); err != nil {
				w.Why = fmt.Sprintf("could not delete the comment: %v", err)
				wire.Write(s.out, w)
				return
			}
		}
		w.OK, w.ID = true, *msg.ID
		wire.Write(s.out, w)
		s.sendReview()
	case "submit":
		w := wire.Written{Type: "written"}
		if path, count, err := s.submit(msg.Hold); err == nil {
			w.OK, w.Path, w.Count = true, path, count
			w.Line = strings.NewReplacer("{path}", path, "{count}", strconv.Itoa(count), "{s}", plural(count)).Replace(s.cfg.SubmitReview)
		} else if err == errNothingToSend {
			w.Why = err.Error()
		} else {
			w.Why = "the review could not be written"
		}
		wire.Write(s.out, w)
		s.sendReview()
	case "copied":
		if msg.Path == "" || msg.Path != s.held {
			return
		}
		next := s.notes.Clone()
		for _, id := range s.heldIDs {
			if c := next.Find(id); c != nil && c.State == comments.Open {
				c.State = comments.Sent
				next.Dirty = true
			}
		}
		if err := s.save(next); err != nil {
			wire.Write(s.out, wire.Noted{Type: "noted", Operation: "copied", Why: fmt.Sprintf("could not mark the comments sent: %v", err)})
			return
		}
		s.held, s.heldIDs = "", nil
		s.sendReview()
	}
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

func (s *session) fail(err error) {
	s.failed = err.Error()
	if errors.Is(err, gitx.ErrNotARepo) {
		s.failed += ": " + s.dir
	}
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
	if err := s.rv.Regenerate(); err != nil {
		s.fail(err)
		return
	}
	s.failed = ""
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
	// Keep the reconciled positions in memory and retry on the next save.
	_ = s.save(s.notes)
}

// comment puts a remark on line new of path, or on removed line old when new
// is 0: there it lands on the hunk's first surviving line, marked removed.
func (s *session) comment(path string, newNo, oldNo uint32, body string, send bool) (uint32, string, error) {
	if strings.TrimSpace(body) == "" {
		return 0, "", errEmpty
	}
	f := s.rv.Find(path)
	if f == nil {
		return 0, "", errNoFile
	}
	line := newNo
	if line == 0 {
		h := hunkOfRemoved(f, oldNo)
		if h == nil {
			return 0, "", errNoLine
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
	next := s.notes.Clone()
	id := next.Add(path, line, body, anchor, newNo == 0)
	if newNo == 0 {
		c := next.Find(id)
		c.Old = oldNo
		for _, l := range f.Lines {
			if l.Kind == diff.Del && l.Old == oldNo {
				c.Gone = l.Text
				break
			}
		}
	}
	var said string
	if send {
		next.Find(id).State = comments.Sent
		text := strings.NewReplacer("\r", " ", "\n", " ").Replace(strings.TrimSpace(body))
		said = fmt.Sprintf("%s:%d - %s", path, line, text)
	}
	if err := s.save(next); err != nil {
		return 0, "", fmt.Errorf("could not save the comment: %w", err)
	}
	return id, said, nil
}

// removedRow is the old-side number of the deleted line c was written on, or 0
// when the diff no longer shows it: the note then sits on its surviving line.
func removedRow(f *diff.File, c comments.Comment) uint32 {
	if !c.Removed || c.Gone == "" {
		return 0
	}
	var best uint32
	for _, l := range f.Lines {
		if l.Kind == diff.Del && l.Text == c.Gone && (best == 0 || gap(l.Old, c.Old) < gap(best, c.Old)) {
			best = l.Old
		}
	}
	return best
}

func gap(a, b uint32) uint32 {
	if a > b {
		return a - b
	}
	return b - a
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

// submit writes the review file. With hold the comments stay open until a
// "copied" names the file, so a review the app failed to hand on is not lost.
func (s *session) submit(hold bool) (string, int, error) {
	n := 1
	for ; ; n++ {
		_, err := os.Lstat(filepath.Join(s.dir, stateDir, fmt.Sprintf("review-%d.md", n)))
		if errors.Is(err, os.ErrNotExist) {
			break
		}
		if err != nil {
			return "", 0, err
		}
	}
	rel := fmt.Sprintf("%s/review-%d.md", stateDir, n)
	md, count := comments.Render(s.notes, n)
	if count == 0 {
		return "", 0, errNothingToSend
	}
	if err := s.writeState(rel, md); err != nil {
		return "", 0, err
	}
	if hold {
		s.held, s.heldIDs = rel, nil
		for _, c := range s.notes.Items() {
			if c.State == comments.Open {
				s.heldIDs = append(s.heldIDs, c.ID)
			}
		}
		return rel, count, nil
	}
	next := s.notes.Clone()
	next.MarkSent()
	if err := s.save(next); err != nil {
		return "", 0, errors.Join(err, os.Remove(filepath.Join(s.dir, rel)))
	}
	return rel, count, nil
}

func (s *session) save(next *comments.Store) error {
	if next.Dirty {
		if s.rv.Target != nil {
			return errTwoTrees
		}
		if err := s.writeState(notesFile, comments.Write(next)); err != nil {
			return err
		}
		next.Dirty = false
	}
	s.notes = next
	return nil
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
	return replaceStateFile(filepath.Join(s.dir, rel), bytes.NewReader(data))
}

func replaceStateFile(path string, data io.Reader) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+"-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, writeErr := io.Copy(tmp, data)
	if writeErr == nil {
		writeErr = tmp.Chmod(0o644)
	}
	if writeErr == nil {
		writeErr = tmp.Sync()
	}
	if err := errors.Join(writeErr, tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// sendReview is the review, or once per failure the error in its place: an
// empty file list would read as nothing to review.
func (s *session) sendReview() {
	if s.failed != "" {
		if s.failed != s.told {
			s.told = s.failed
			wire.Write(s.out, wire.Error{Type: "error", Message: s.failed})
		}
		return
	}
	s.told = ""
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
			n := wire.Note{ID: c.ID, Line: c.Line, Body: c.Body, State: string(c.State)}
			if old := removedRow(f, c); old != 0 {
				n.Line, n.Removed = old, true
			}
			notes = append(notes, n)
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
