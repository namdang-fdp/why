// SPDX-License-Identifier: Apache-2.0

// Package config reads the two settings the backend uses. Global file first,
// then the repository's `.why/config.toml`, key by key. A missing or broken
// file is the defaults, never an error.
package config

import (
	"os"
	"path/filepath"

	"github.com/BurntSushi/toml"
)

type Config struct {
	Ignore       []string // globs kept out of the review
	SubmitReview string   // the line telling the agent a review is ready
}

type file struct {
	Review struct {
		Ignore *[]string `toml:"ignore"`
	} `toml:"review"`
	Templates struct {
		SubmitReview *string `toml:"submit_review"`
	} `toml:"templates"`
}

// GlobalPath is $XDG_CONFIG_HOME/why/config.toml, else ~/.config/why/config.toml.
func GlobalPath() string {
	if x := os.Getenv("XDG_CONFIG_HOME"); x != "" {
		return filepath.Join(x, "why", "config.toml")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "why", "config.toml")
}

func Load(repo string) Config {
	c := Config{SubmitReview: "review ready: {path} ({count} comment{s})"}
	for _, p := range []string{GlobalPath(), filepath.Join(repo, ".why", "config.toml")} {
		var f file
		if _, err := toml.DecodeFile(p, &f); err != nil {
			continue
		}
		if f.Review.Ignore != nil {
			c.Ignore = *f.Review.Ignore
		}
		if f.Templates.SubmitReview != nil {
			c.SubmitReview = *f.Templates.SubmitReview
		}
	}
	return c
}
