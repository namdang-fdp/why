// SPDX-License-Identifier: Apache-2.0

package config

import (
	"os"
	"path/filepath"
	"testing"
)

func put(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDefaults(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	c := Load(t.TempDir())
	if len(c.Ignore) != 0 || c.SubmitReview != "review ready: {path} ({count} comment{s})" {
		t.Fatalf("%+v", c)
	}
}

func TestRepoOverridesGlobal(t *testing.T) {
	xdg, repo := t.TempDir(), t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", xdg)
	put(t, filepath.Join(xdg, "why", "config.toml"), "[review]\nignore = [\"a\"]\n[templates]\nsubmit_review = \"global {path}\"\nunknown_key = 1\n")
	put(t, filepath.Join(repo, ".why", "config.toml"), "[templates]\nsubmit_review = \"repo {path}\"\n")
	c := Load(repo)
	if len(c.Ignore) != 1 || c.Ignore[0] != "a" || c.SubmitReview != "repo {path}" {
		t.Fatalf("%+v", c)
	}
	put(t, filepath.Join(repo, ".why", "config.toml"), "[review]\nignore = [\"b\"]\n")
	if c := Load(repo); len(c.Ignore) != 1 || c.Ignore[0] != "b" || c.SubmitReview != "global {path}" {
		t.Fatalf("%+v", c)
	}
}

func TestBrokenTomlFallsBack(t *testing.T) {
	xdg := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", xdg)
	put(t, filepath.Join(xdg, "why", "config.toml"), "[review\nignore = ")
	if c := Load(t.TempDir()); c.SubmitReview == "" {
		t.Fatalf("%+v", c)
	}
}
