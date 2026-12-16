// SPDX-License-Identifier: Apache-2.0

package syntax

import "testing"

func has(runs [][3]uint32, start, kind uint32) bool {
	for _, r := range runs {
		if r[0] == start && r[2] == kind {
			return true
		}
	}
	return false
}

func TestGoKeywordAndString(t *testing.T) {
	lines := Lex("main.go", "package main\nvar s = \"x\"\n")
	if len(lines) != 2 {
		t.Fatalf("%d lines", len(lines))
	}
	if !has(lines[0], 0, Keyword) {
		t.Errorf("line 0 runs %v", lines[0])
	}
	if !has(lines[1], 8, String) {
		t.Errorf("line 1 runs %v", lines[1])
	}
	for _, r := range lines[1] {
		if r[2] == Text {
			t.Errorf("kind 0 run sent: %v", r)
		}
	}
}

func TestMultiLineComment(t *testing.T) {
	lines := Lex("a.go", "/* one\ntwo */\nx := 1\n")
	if !has(lines[1], 0, Comment) {
		t.Fatalf("second line of a block comment: %v", lines[1])
	}
}

func TestMarkdownHeading(t *testing.T) {
	if lines := Lex("README.md", "# Title\n"); !has(lines[0], 0, Heading) {
		t.Fatalf("%v", lines)
	}
}

func TestUnknownExtensionNoRuns(t *testing.T) {
	if lines := Lex("data.qqq", "if x then y\n"); len(lines) != 0 {
		t.Fatalf("%v", lines)
	}
}

func TestRunsInvalidUTF8KeepByteOffsets(t *testing.T) {
	lines := Lex("a.go", "var a = \"\xff\"\nvar b = 1\n")
	if len(lines) != 2 || !has(lines[1], 8, Number) {
		t.Fatalf("%v", lines)
	}
	for _, r := range lines[0] {
		if r[0]+r[1] > uint32(len("var a = \"\xff\"")) {
			t.Fatalf("run past the line: %v", r)
		}
	}
}

func TestUnicodeByteOffsets(t *testing.T) {
	lines := Lex("a.go", "s := \"ñ\" // c\n")
	// "s := \"ñ\" " is 10 bytes: ñ is two.
	if !has(lines[0], 10, Comment) {
		t.Fatalf("%v", lines)
	}
}
