// SPDX-License-Identifier: Apache-2.0

package reviewer

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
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

func start(t *testing.T, dir string) *harness {
	t.Helper()
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	s := &harness{t: t, in: inW, lines: make(chan map[string]any, 100), done: make(chan int, 1)}
	go func() {
		s.done <- Run(dir, config.Config{SubmitReview: "review ready: {path} ({count} comment{s})"}, "9.9.9", inR, outW)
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

func TestCommentOnRemovedLine(t *testing.T) {
	s := start(t, repo(t))
	s.next("files")
	s.send(`{"type":"comment","path":"a.go","new":0,"old":3,"text":"gone","pane":""}`)
	s.next("noted")
	s.send(`{"type":"open","path":"a.go"}`)
	// Lands on the hunk's first surviving line, "package a".
	notes := s.next("file")["notes"].([]any)
	if n := notes[0].(map[string]any); n["line"].(float64) != 1 || n["removed"] != true {
		t.Fatalf("%v", n)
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

func TestNotARepoIsEmptyReview(t *testing.T) {
	s := start(t, t.TempDir())
	if f := s.next("files"); len(f["files"].([]any)) != 0 {
		t.Fatalf("%v", f)
	}
}
