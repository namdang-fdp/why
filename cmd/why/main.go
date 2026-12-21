// SPDX-License-Identifier: Apache-2.0

// why: read what your agent wrote. The backend of the WHY desktop app.
package main

import (
	"flag"
	"fmt"
	"os"

	"github.com/namdang-fdp/why/internal/config"
	"github.com/namdang-fdp/why/internal/reviewer"
	"github.com/namdang-fdp/why/internal/risk"
)

const version = "0.1.0"

const usage = `why - read what your agent wrote

usage: why risk [--base R] [--target R] [--strict]
                             what the change did to the tests; exit 1 when weakened
       why __review          the desktop app's review backend (JSON lines on stdio)
       why --version
`

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	if len(args) == 0 {
		fmt.Print(usage)
		return 2
	}
	cwd, err := os.Getwd()
	if err != nil {
		fmt.Fprintln(os.Stderr, "why:", err)
		return 1
	}
	switch args[0] {
	case "-v", "--version", "version":
		fmt.Println("why", version)
	case "-h", "--help", "help":
		fmt.Print(usage)
	case "__review":
		cfg := config.Load(cwd)
		return reviewer.RunScoped(cwd, cfg, version, os.Getenv("WHY_REVIEW_BASE"), os.Getenv("WHY_REVIEW_TARGET"), os.Stdin, os.Stdout)
	case "risk":
		fs := flag.NewFlagSet("risk", flag.ContinueOnError)
		base := fs.String("base", "HEAD", "left side of the diff")
		target := fs.String("target", "", "right side as a tree; empty is the working tree")
		strict := fs.Bool("strict", false, "fail on fewer assertions too")
		if fs.Parse(args[1:]) != nil {
			return 2
		}
		var t *string
		if *target != "" {
			t = target
		}
		return risk.Run(os.Stdout, cwd, *base, t, config.Load(cwd).Ignore, *strict)
	default:
		fmt.Fprintf(os.Stderr, "why: unknown command %q\n\n%s", args[0], usage)
		return 2
	}
	return 0
}
