// SPDX-License-Identifier: Apache-2.0

// Package gitx runs git and turns its output into diffs.
package gitx

import (
	"bytes"
	"errors"
	"fmt"
	"hash/fnv"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/namdang-fdp/why/internal/diff"
)

var ErrNotARepo = errors.New("not a git repository")

// sniffBytes is how far a NUL byte marks a file binary, as git decides it.
const sniffBytes = 8000

// Run runs git in dir with stable, lock-free options and returns stdout.
func Run(dir string, args ...string) ([]byte, error) {
	cmd := exec.Command("git", append([]string{"--no-optional-locks", "-c", "core.quotePath=false", "-C", dir}, args...)...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		if strings.Contains(strings.ToLower(stderr.String()), "not a git repository") || !insideRepo(dir) {
			return out, ErrNotARepo
		}
		return out, fmt.Errorf("git %s: %w: %s", args[0], err, strings.TrimSpace(stderr.String()))
	}
	return out, nil
}

func insideRepo(dir string) bool {
	return exec.Command("git", "-C", dir, "rev-parse", "--git-dir").Run() == nil
}

func pathspec(ignore []string) []string {
	if len(ignore) == 0 {
		return nil
	}
	spec := []string{"--", "."}
	for _, p := range ignore {
		spec = append(spec, ":(exclude)"+p)
	}
	return spec
}

func gitDiff(dir string, ignore []string, refs ...string) ([]diff.File, error) {
	args := append([]string{"diff"}, refs...)
	args = append(args, "--no-color", "--no-ext-diff", "--find-renames", "-U3", "--src-prefix=a/", "--dst-prefix=b/")
	out, err := Run(dir, append(args, pathspec(ignore)...)...)
	if err != nil {
		return nil, err
	}
	return diff.Parse(string(out))
}

// DiffWorking is base against the working tree, untracked files included as added.
// A repository with no commit yet diffs its index instead of failing.
func DiffWorking(dir, base string, ignore []string) ([]diff.File, error) {
	var (
		extra    []diff.File
		extraErr error
		wg       sync.WaitGroup
	)
	wg.Add(1)
	go func() { // the two git calls are independent; run them side by side
		defer wg.Done()
		extra, extraErr = untracked(dir, ignore)
	}()
	files, err := gitDiff(dir, ignore, base)
	if err != nil && !errors.Is(err, ErrNotARepo) && base == "HEAD" && !hasCommit(dir) {
		files, err = gitDiff(dir, ignore, "--cached")
	}
	wg.Wait()
	if err != nil {
		return nil, err
	}
	if extraErr != nil {
		return nil, extraErr
	}
	return append(files, extra...), nil
}

// DiffAt is tree against tree: nothing is untracked between two commits.
func DiffAt(dir, base, target string, ignore []string) ([]diff.File, error) {
	return gitDiff(dir, ignore, base, target)
}

func hasCommit(dir string) bool {
	_, err := Run(dir, "rev-parse", "--verify", "-q", "HEAD")
	return err == nil
}

func untracked(dir string, ignore []string) ([]diff.File, error) {
	out, err := Run(dir, append([]string{"ls-files", "--others", "--exclude-standard", "-z"}, pathspec(ignore)...)...)
	if err != nil {
		return nil, err
	}
	var files []diff.File
	for _, rel := range strings.Split(string(out), "\x00") {
		if rel == "" {
			continue
		}
		b, err := ReadWorking(dir, rel)
		if err != nil {
			continue // gone between the listing and the read
		}
		if bytes.IndexByte(b[:min(len(b), sniffBytes)], 0) >= 0 {
			files = append(files, diff.File{OldPath: "/dev/null", NewPath: rel, Status: "binary"})
			continue
		}
		files = append(files, synthesiseAdd(rel, string(b)))
	}
	return files, nil
}

func synthesiseAdd(path, text string) diff.File {
	text = strings.TrimSuffix(text, "\n")
	f := diff.File{OldPath: "/dev/null", NewPath: path, Status: "added"}
	if text == "" {
		f.Hunks = []diff.Hunk{{NewStart: 1}}
		return f
	}
	parts := strings.Split(text, "\n")
	f.Lines = make([]diff.Line, len(parts))
	for i, l := range parts {
		f.Lines[i] = diff.Line{Kind: diff.Add, New: uint32(i + 1), Text: strings.TrimRight(l, "\r")}
	}
	f.Added = uint32(len(parts))
	f.Hunks = []diff.Hunk{{Lo: 0, Hi: len(parts), NewStart: 1, NewCount: f.Added}}
	return f
}

// ReadWorking is path on disk as git sees it: a symlink is its target's name,
// never the target's content, which may be outside the repository.
func ReadWorking(dir, path string) ([]byte, error) {
	p := filepath.Join(dir, path)
	st, err := os.Lstat(p)
	if err != nil {
		return nil, err
	}
	if st.Mode()&os.ModeSymlink != 0 {
		target, err := os.Readlink(p)
		return []byte(target), err
	}
	return os.ReadFile(p)
}

// Show is the bytes of path at ref; false when the ref or the path is absent.
func Show(dir, ref, path string) ([]byte, bool) {
	out, err := Run(dir, "show", ref+":"+path)
	return out, err == nil
}

// StatusSignature changes whenever a file the review could show changes: the
// porcelain status, plus size and mtime of every path in it, because an edit
// to an already-modified file leaves the status line as it was, plus HEAD,
// because a pull or reset on a clean tree leaves the status as it was too.
func StatusSignature(dir string) (string, error) {
	out, err := Run(dir, "status", "--porcelain=v1", "-z", "--branch", "--untracked-files=all")
	if err != nil {
		return "", err
	}
	h := fnv.New64a()
	h.Write(out)
	head, _ := Run(dir, "rev-parse", "-q", "--verify", "HEAD") // empty while HEAD is unborn
	h.Write(head)
	for _, entry := range strings.Split(string(out), "\x00") {
		if len(entry) < 4 || entry[2] != ' ' {
			continue // the branch line, or the old name after a rename
		}
		if st, err := os.Lstat(filepath.Join(dir, entry[3:])); err == nil {
			fmt.Fprintf(h, "%d:%d;", st.Size(), st.ModTime().UnixNano())
		}
	}
	return fmt.Sprintf("%x", h.Sum64()), nil
}
