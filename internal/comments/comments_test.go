// SPDX-License-Identifier: Apache-2.0

package comments

import (
	"bufio"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestCarryLineInsertAbove(t *testing.T) {
	from := "fn alpha() void {\n    const a = 1;\n    const b = 2;\n    return a + b;\n}\n\nfn beta() void {\n    unreachable;\n}\n"
	to := "const std = @import(\"std\");\n\n" + from
	if n, ok := CarryLine(from, to, 3); !ok || n != 5 {
		t.Fatalf("got %d %v", n, ok)
	}
	if n, ok := CarryLine(from, to, 0); !ok || n != 2 {
		t.Fatalf("got %d %v", n, ok)
	}
}

func TestCarryLineGoneIsStale(t *testing.T) {
	from := "alpha\nbravo\ncharlie\ndelta\necho\nfoxtrot\ngolf\n"
	if _, ok := CarryLine(from, "alpha\nbravo\ngolf\n", 3); ok {
		t.Fatal("a deleted line was placed")
	}
	if _, ok := CarryLine("a\nb\n", "a\nb\n", 99); ok {
		t.Fatal("past the end was placed")
	}
}

func TestCarryLineReindent(t *testing.T) {
	from := "fn f() {\n    if (a) {\n        return b;\n    }\n}\n"
	to := "fn f() {\n  if (a) {\n    return b;\n  }\n}\n"
	if n, ok := CarryLine(from, to, 2); !ok || n != 2 {
		t.Fatalf("got %d %v", n, ok)
	}
}

// The scenarios in tests/fixtures, carried one version at a time as the review does.
func TestAnchorFixtures(t *testing.T) {
	root := "../../tests/fixtures"
	dirs, _ := os.ReadDir(root)
	hits, runs := 0, 0
	for _, d := range dirs {
		notes := filepath.Join(root, d.Name(), "notes.txt")
		f, err := os.Open(notes)
		if err != nil {
			continue
		}
		var versions []string
		for i := 0; ; i++ {
			b, err := os.ReadFile(filepath.Join(root, d.Name(), "v"+strconv.Itoa(i)+".txt"))
			if err != nil {
				break
			}
			versions = append(versions, string(b))
		}
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			cols := strings.Fields(sc.Text())
			if len(cols) == 0 || strings.HasPrefix(cols[0], "#") {
				continue
			}
			line, _ := strconv.Atoi(cols[1])
			cur, alive := uint32(line-1), true
			for v := 1; v < len(versions) && v+1 < len(cols); v++ {
				if alive {
					cur, alive = CarryLine(versions[v-1], versions[v], cur)
				}
				runs++
				want := cols[v+1]
				got := "stale"
				if alive {
					got = strconv.Itoa(int(cur) + 1)
				}
				if got == want {
					hits++
				} else {
					t.Logf("%s %s v%d: got %s want %s", d.Name(), cols[0], v, got, want)
				}
			}
		}
		f.Close()
	}
	if runs == 0 {
		t.Fatal("no fixtures found")
	}
	rate := float64(hits) / float64(runs)
	t.Logf("anchor hit rate %d/%d = %.0f%%", hits, runs, rate*100)
	if rate < 0.9 {
		t.Fatalf("hit rate %.2f below the 0.90 gate", rate)
	}
}

func TestJsonlRoundTrip(t *testing.T) {
	s := &Store{}
	s.Add("a.go", 3, "open <one> & \"q\"\nline2", "x := 1", false)
	id := s.Add("b.go", 7, "sent", "y", true)
	s.Find(id).State = Sent
	st := s.Add("c.go", 1, "stale", "", false)
	s.Find(st).State = Stale
	out := Write(s)
	if !strings.Contains(string(out), "<one> &") {
		t.Fatalf("HTML-escaped: %s", out)
	}
	if !strings.HasPrefix(string(out), `{"id":1,"line":3,"state":"open","path":"a.go","anchor":"x := 1","body":`) {
		t.Fatalf("field order: %s", out)
	}
	back := Read(out)
	if len(back.Items()) != 3 {
		t.Fatalf("%+v", back.Items())
	}
	for i, c := range s.Items() {
		if back.Items()[i] != c {
			t.Errorf("item %d: %+v != %+v", i, back.Items()[i], c)
		}
	}
	if n := back.Add("d.go", 1, "next", "", false); n != 4 {
		t.Errorf("next id = %d", n)
	}
}

func TestReadSkipsBadLine(t *testing.T) {
	s := Read([]byte("{nope\n" + `{"id":5,"line":1,"state":"open","path":"a","anchor":"","body":"b"}` + "\n"))
	if len(s.Items()) != 1 || s.Items()[0].ID != 5 {
		t.Fatalf("%+v", s.Items())
	}
}

func TestReconcileRevivesStale(t *testing.T) {
	s := &Store{}
	id := s.Add("a", 2, "b", "target line", false)
	s.Find(id).State = Stale
	s.Reconcile("a", "x\ny\ntarget line\n", true)
	if c := s.Find(id); c.State != Open || c.Line != 3 {
		t.Fatalf("%+v", c)
	}
}

func TestCarryMovesAndStales(t *testing.T) {
	s := &Store{}
	keep := s.Add("a", 2, "k", "two", false)
	gone := s.Add("a", 3, "g", "three", false)
	s.Carry("a", "one\ntwo\nthree\nfour\nfive\nsix\n", "zero\none\ntwo\nfour\nfive\nsix\n")
	if c := s.Find(keep); c.Line != 3 || c.State != Open {
		t.Fatalf("keep %+v", c)
	}
	if c := s.Find(gone); c.State != Stale {
		t.Fatalf("gone %+v", c)
	}
}

func TestRender(t *testing.T) {
	s := &Store{}
	s.Add("b.go", 9, "second file", "", false)
	s.Add("a.go", 20, "later", "", false)
	s.Add("a.go", 4, "multi\nline", "", true)
	sent := s.Add("a.go", 1, "already sent", "", false)
	s.Find(sent).State = Sent
	md, n := Render(s, 2)
	want := "# Review 2\n\n## b.go\n\n- **line 9**\n\n  > second file\n\n## a.go\n\n- **line 4** _(about code removed in this hunk)_\n\n  > multi\n  > line\n\n- **line 20**\n\n  > later\n"
	if string(md) != want || n != 3 {
		t.Fatalf("n=%d\n%s", n, md)
	}
	if md, n := Render(&Store{}, 1); n != 0 || !strings.HasSuffix(string(md), "\nNo open comments.\n") {
		t.Fatalf("%q", md)
	}
}
