// SPDX-License-Identifier: Apache-2.0

package reviewer

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/namdang-fdp/why/internal/config"
	"github.com/namdang-fdp/why/internal/testrepo"
	"github.com/namdang-fdp/why/internal/wire"
)

type harness struct {
	t     *testing.T
	in    *io.PipeWriter
	lines chan map[string]any
	done  chan int
}

func start(t *testing.T, dir string) *harness { return startAt(t, dir, "", "") }

// startAt serves dir against base, HEAD when empty: the working tree, or the
// tree target when it is set.
func startAt(t *testing.T, dir, base, target string) *harness {
	t.Helper()
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	s := &harness{t: t, in: inW, lines: make(chan map[string]any, 100), done: make(chan int, 1)}
	go func() {
		cfg := config.Config{SubmitReview: "review ready: {path} ({count} comment{s})"}
		s.done <- RunScoped(dir, cfg, "9.9.9", base, target, inR, outW)
		outW.Close()
	}()
	go func() {
		sc := bufio.NewScanner(outR)
		sc.Buffer(nil, 1<<24)
		for sc.Scan() {
			var m map[string]any
			if err := json.Unmarshal(sc.Bytes(), &m); err != nil {
				t.Errorf("bad line %q", sc.Text())
				continue
			}
			s.lines <- m
		}
		close(s.lines)
	}()
	t.Cleanup(func() { inW.Close() })
	return s
}

func (s *harness) send(line string) {
	if _, err := io.WriteString(s.in, line+"\n"); err != nil {
		s.t.Fatal(err)
	}
}

// next is the next message of type typ, skipping others.
func (s *harness) next(typ string) map[string]any {
	s.t.Helper()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case m, ok := <-s.lines:
			if !ok {
				s.t.Fatalf("stream ended waiting for %s", typ)
			}
			if m["type"] == typ {
				return m
			}
		case <-deadline:
			s.t.Fatalf("no %s within 3s", typ)
		}
	}
}

// failure is the next message, which must be an error naming want, and the
// only message while the failure lasts.
func (s *harness) failure(want string) {
	s.t.Helper()
	select {
	case m := <-s.lines:
		if msg, _ := m["message"].(string); m["type"] != "error" || !strings.Contains(msg, want) {
			s.t.Fatalf("not an error about %q: %v", want, m)
		}
	case <-time.After(3 * time.Second):
		s.t.Fatal("no error within 3s")
	}
	select {
	case m := <-s.lines:
		s.t.Fatalf("after the error: %v", m)
	case <-time.After(retry + 3*tick): // long enough for one failed retry
	}
}

func repo(t *testing.T) string {
	dir := testrepo.New(t)
	testrepo.Write(t, dir, "a.go", "package a\n\nvar x = 1\n")
	testrepo.Commit(t, dir)
	testrepo.Write(t, dir, "a.go", "package a\n\nvar x = 2\n")
	return dir
}

func TestHelloThenFiles(t *testing.T) {
	s := start(t, repo(t))
	if m := <-s.lines; m["type"] != "hello" || m["protocol"].(float64) != wire.Protocol || m["version"] != "9.9.9" {
		t.Fatalf("first message is not the hello: %v", m)
	}
	m := <-s.lines
	if m["type"] != "files" {
		t.Fatalf("%v", m)
	}
	files := m["files"].([]any)
	if len(files) != 1 || files[0].(map[string]any)["path"] != "a.go" {
		t.Fatalf("%v", m)
	}
}

func TestOpenSendsFileThenFresh(t *testing.T) {
	s := start(t, repo(t))
	s.next("files")
	s.send(`{"type":"open","path":"a.go"}`)
	f := s.next("file")
	lines := f["lines"].([]any)
	if len(lines) == 0 || f["notes"] == nil {
		t.Fatalf("%v", f)
	}
	if runs := lines[0].(map[string]any)["runs"].([]any); len(runs) == 0 {
		t.Fatalf("no colour: %v", lines[0])
	}
	if fr := s.next("fresh"); fr["path"] != "a.go" || fr["total"].(float64) != 0 {
		t.Fatalf("%v", fr)
	}
}

func TestCommentThenSubmit(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"why 2?","pane":""}`)
	if n := s.next("noted"); n["ok"] != true || n["id"].(float64) != 1 {
		t.Fatalf("%v", n)
	}
	if f := s.next("files"); f["files"].([]any)[0].(map[string]any)["comments"].(float64) != 1 {
		t.Fatalf("%v", f)
	}
	s.send(`{"type":"submit","pane":""}`)
	w := s.next("written")
	if w["ok"] != true || w["path"] != ".why/review-1.md" || w["count"].(float64) != 1 || w["line"] != "review ready: .why/review-1.md (1 comment)" {
		t.Fatalf("%v", w)
	}
	md, err := os.ReadFile(filepath.Join(dir, ".why", "review-1.md"))
	if err != nil || !strings.Contains(string(md), "> why 2?") {
		t.Fatalf("%q %v", md, err)
	}
	if ig, _ := os.ReadFile(filepath.Join(dir, ".why", ".gitignore")); string(ig) != "*\n" {
		t.Fatalf("gitignore %q", ig)
	}
	s.send(`{"type":"submit","pane":""}`)
	if w := s.next("written"); w["ok"] != false || w["why"] != "no comments to send" {
		t.Fatalf("%v", w)
	}
}

func TestHeldSubmitTurnsSentOnlyWhenCopied(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"why 2?"}`)
	s.next("noted")
	s.send(`{"type":"submit","pane":"","hold":true}`)
	if w := s.next("written"); w["ok"] != true || w["path"] != ".why/review-1.md" {
		t.Fatalf("%v", w)
	}
	// The copy failed: nothing was marked, so the next submit carries the comment again.
	s.send(`{"type":"submit","pane":"","hold":true}`)
	if w := s.next("written"); w["ok"] != true || w["path"] != ".why/review-2.md" {
		t.Fatalf("%v", w)
	}
	s.send(`{"type":"copied","path":".why/review-1.md"}`) // no longer the held file: ignored
	s.send(`{"type":"review"}`)
	if f := s.next("files"); f["files"].([]any)[0].(map[string]any)["comments"].(float64) != 1 {
		t.Fatalf("a stale copied marked the comments: %v", f)
	}
	s.send(`{"type":"copied","path":".why/review-2.md"}`)
	for {
		if f := s.next("files"); f["files"].([]any)[0].(map[string]any)["comments"].(float64) == 0 {
			break
		}
	}
	s.send(`{"type":"submit","pane":""}`)
	if w := s.next("written"); w["ok"] != false || w["why"] != "no comments to send" {
		t.Fatalf("%v", w)
	}
}

func TestCommentOnRemovedLine(t *testing.T) {
	s := start(t, repo(t))
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":0,"old":3,"text":"gone","pane":""}`)
	s.next("noted")
	s.send(`{"type":"open","path":"a.go"}`)
	// Shown on the deleted row, old-side line 3, so the app can draw and delete it.
	notes := s.next("file")["notes"].([]any)
	if n := notes[0].(map[string]any); n["line"].(float64) != 3 || n["removed"] != true {
		t.Fatalf("%v", n)
	}
	s.send(`{"type":"uncomment","id":1}`)
	if n := s.next("noted"); n["ok"] != true {
		t.Fatalf("%v", n)
	}
}

func TestRemovedCommentWithoutItsRowSitsOnSurvivingLine(t *testing.T) {
	dir := repo(t)
	// Written before the store kept the deleted line: only the surviving line is known.
	testrepo.Write(t, dir, notesFile, `{"id":1,"line":1,"state":"open","path":"a.go","removed":true,"anchor":"package a","body":"gone"}`+"\n")
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"open","path":"a.go"}`)
	notes := s.next("file")["notes"].([]any)
	if n := notes[0].(map[string]any); n["line"].(float64) != 1 || n["removed"] != false {
		t.Fatalf("%v", n)
	}
}

func TestTwoTreesLeaveWorktreeCommentsAlone(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"why 2?","pane":""}`)
	s.next("noted")
	s.in.Close()
	<-s.done
	before, err := os.ReadFile(filepath.Join(dir, notesFile))
	if err != nil {
		t.Fatal(err)
	}

	// The PR head has other text on that line: reconciling there would mark it stale.
	testrepo.Git(t, dir, "stash", "-u")
	testrepo.Git(t, dir, "checkout", "-q", "-b", "pr")
	testrepo.Write(t, dir, "a.go", "package a\n\nvar y = 9\n")
	testrepo.Commit(t, dir)
	testrepo.Git(t, dir, "checkout", "-q", "-")
	testrepo.Git(t, dir, "stash", "pop")

	p := startAt(t, dir, "", "pr")
	p.next("files")
	p.send(`{"type":"open","path":"a.go"}`)
	if notes := p.next("file")["notes"].([]any); len(notes) != 0 {
		t.Fatalf("worktree notes shown on two trees: %v", notes)
	}
	p.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"pr","pane":""}`)
	if n := p.next("noted"); n["ok"] != false {
		t.Fatalf("%v", n)
	}
	p.in.Close()
	<-p.done
	if after, _ := os.ReadFile(filepath.Join(dir, notesFile)); string(after) != string(before) {
		t.Fatalf("worktree notes changed:\n%s\nwas\n%s", after, before)
	}
}

func TestCommentChangesFailWhenStateIsReadOnly(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"existing"}`)
	if n := s.next("noted"); n["ok"] != true {
		t.Fatalf("%v", n)
	}
	path := filepath.Join(dir, notesFile)
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	state := filepath.Join(dir, stateDir)
	if err := os.Chmod(state, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chmod(state, 0o755); err != nil {
			t.Error(err)
		}
	})
	if f, err := os.CreateTemp(state, "probe-"); err == nil {
		f.Close()
		os.Remove(f.Name())
		t.Skip("filesystem permissions allow writes to a read-only directory")
	}

	const add = `{"type":"comment","path":"a.go","new":3,"old":0,"text":"retry me"}`
	const remove = `{"type":"uncomment","id":1}`
	s.send(add)
	if n := s.next("noted"); n["ok"] != false || !strings.Contains(n["why"].(string), "could not save") {
		t.Fatalf("add: %v", n)
	}
	s.send(remove)
	if n := s.next("noted"); n["ok"] != false || n["op"] != "uncomment" || !strings.Contains(n["why"].(string), "could not delete") {
		t.Fatalf("remove: %v", n)
	}
	s.send(`{"type":"open","path":"a.go"}`)
	notes := s.next("file")["notes"].([]any)
	if len(notes) != 1 || notes[0].(map[string]any)["body"] != "existing" {
		t.Fatalf("in-memory notes changed: %v", notes)
	}
	if after, err := os.ReadFile(path); err != nil || string(after) != string(before) {
		t.Fatalf("stored notes changed: %q, %v", after, err)
	}

	if err := os.Chmod(state, 0o755); err != nil {
		t.Fatal(err)
	}
	s.send(add)
	if n := s.next("noted"); n["ok"] != true || n["id"] != float64(2) {
		t.Fatalf("add retry: %v", n)
	}
	s.send(remove)
	if n := s.next("noted"); n["ok"] != true || n["op"] != "uncomment" || n["id"] != float64(1) {
		t.Fatalf("remove retry: %v", n)
	}
	if after, err := os.ReadFile(path); err != nil || strings.Contains(string(after), "existing") || !strings.Contains(string(after), "retry me") {
		t.Fatalf("stored notes after retry: %q, %v", after, err)
	}
}

func TestSubmitWithOnlyStaleComments(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"why 2?"}`)
	if n := s.next("noted"); n["ok"] != true {
		t.Fatalf("%v", n)
	}
	s.send(`{"type":"open","path":"a.go"}`)
	s.next("file")
	testrepo.Write(t, dir, "a.go", "package a\n\nvar x = 3\n")
	for {
		notes := s.next("file")["notes"].([]any)
		if len(notes) == 1 && notes[0].(map[string]any)["state"] == "stale" {
			break
		}
	}
	s.send(`{"type":"submit","pane":""}`)
	if w := s.next("written"); w["ok"] != true || w["count"] != float64(1) || w["path"] != ".why/review-1.md" {
		t.Fatalf("%v", w)
	}
	md, err := os.ReadFile(filepath.Join(dir, stateDir, "review-1.md"))
	if err != nil || !strings.Contains(string(md), "> why 2?") || !strings.Contains(string(md), "(stale -") {
		t.Fatalf("%q, %v", md, err)
	}
}

func TestInterruptedStateWriteLeavesPreviousFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "comments.jsonl")
	const original = "{\"id\":1}\n"
	const partial = "{\"id\":"
	if err := os.WriteFile(path, []byte(original), 0o644); err != nil {
		t.Fatal(err)
	}
	interrupted := errors.New("interrupted write")
	data := io.MultiReader(strings.NewReader(partial), iotest.ErrReader(interrupted))
	if err := replaceStateFile(path, data); !errors.Is(err, interrupted) {
		t.Fatalf("replace error: %v", err)
	}
	if after, err := os.ReadFile(path); err != nil || string(after) != original {
		t.Fatalf("stored notes changed: %q, %v", after, err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
		t.Fatalf("temporary file remained: %v, %v", files, err)
	}
}

func TestSubmitCanRetryAfterStoreSaveFails(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"retry submit"}`)
	if n := s.next("noted"); n["ok"] != true {
		t.Fatalf("%v", n)
	}
	path := filepath.Join(dir, notesFile)
	backup := path + ".backup"
	if err := os.Rename(path, backup); err != nil {
		t.Fatal(err)
	}
	// The report is writable, but replacing the store with a file must fail.
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	const submit = `{"type":"submit","pane":""}`
	s.send(submit)
	if w := s.next("written"); w["ok"] != false {
		t.Fatalf("%v", w)
	}
	if _, err := os.Stat(filepath.Join(dir, stateDir, "review-1.md")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("failed review still on disk: %v", err)
	}

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, path); err != nil {
		t.Fatal(err)
	}
	s.send(submit)
	if w := s.next("written"); w["ok"] != true || w["count"] != float64(1) || w["path"] != ".why/review-1.md" {
		t.Fatalf("submit retry: %v", w)
	}
}

func TestEmptyCommentRejected(t *testing.T) {
	s := start(t, repo(t))
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"  ","pane":""}`)
	if n := s.next("noted"); n["ok"] != false || n["why"] != "nothing to say" {
		t.Fatalf("%v", n)
	}
	s.send(`{"type":"comment","path":"nope.go","new":3,"old":0,"text":"x","pane":""}`)
	if n := s.next("noted"); n["why"] != "that file is no longer in the review" {
		t.Fatalf("%v", n)
	}
}

func TestEditTriggersFiles(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	testrepo.Write(t, dir, "b.go", "package a\n")
	if f := s.next("files"); len(f["files"].([]any)) != 2 {
		t.Fatalf("%v", f)
	}
}

func TestMarkAndFresh(t *testing.T) {
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"open","path":"a.go"}`)
	s.next("fresh")
	s.send(`{"type":"mark"}`)
	s.next("fresh")
	testrepo.Write(t, dir, "a.go", "package a\n\nvar x = 2\nvar y = 3\n")
	for {
		fr := s.next("fresh")
		if fr["total"].(float64) == 1 {
			if rows := fr["rows"].([]any); len(rows) != 1 {
				t.Fatalf("%v", fr)
			}
			break
		}
	}
	s.send(`{"type":"unmark"}`)
	if fr := s.next("fresh"); fr["total"].(float64) != 0 {
		t.Fatalf("%v", fr)
	}
}

func TestLongLineSkippedNotFatal(t *testing.T) {
	s := start(t, repo(t))
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"` + strings.Repeat("x", 2<<20) + `"}`)
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"short","pane":""}`)
	if n := s.next("noted"); n["ok"] != true {
		t.Fatalf("%v", n)
	}
}

func TestExitsOnStdinClose(t *testing.T) {
	s := start(t, repo(t))
	s.next("files")
	s.in.Close()
	select {
	case code := <-s.done:
		if code != 0 {
			t.Fatalf("exit %d", code)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("still running after stdin closed")
	}
}

func TestNotARepoIsAnError(t *testing.T) {
	t.Parallel()
	s := start(t, t.TempDir())
	<-s.lines // hello
	s.failure("not a git repository")
}

func TestBadBaseIsOneErrorUntilItExists(t *testing.T) {
	t.Parallel()
	for _, target := range []string{"", "HEAD"} {
		dir := repo(t)
		s := startAt(t, dir, "later", target)
		<-s.lines // hello
		s.failure("later")
		// A new ref leaves git status as it was.
		testrepo.Git(t, dir, "branch", "later")
		s.next("files")
	}
}

func TestTreeMovedAwayAndBackKeepsComments(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	s := start(t, dir)
	s.next("files")
	s.send(`{"type":"open","path":"a.go"}`)
	s.next("file")
	s.send(`{"type":"comment","path":"a.go","new":3,"old":0,"text":"why 2?","pane":""}`)
	s.next("noted")
	s.next("fresh")
	if err := os.Rename(dir, dir+"-away"); err != nil {
		t.Fatal(err)
	}
	s.failure("not a git repository")
	if err := os.Rename(dir+"-away", dir); err != nil {
		t.Fatal(err)
	}
	s.next("files")
	if n := s.next("file")["notes"].([]any); len(n) != 1 || n[0].(map[string]any)["state"] != "open" {
		t.Fatalf("%v", n)
	}
}
