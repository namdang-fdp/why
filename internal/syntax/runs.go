// SPDX-License-Identifier: Apache-2.0

// Package syntax colours source text: per line, byte-offset runs of a kind
// the GUI styles as .k1 to .k12.
package syntax

import (
	"strings"
	"unicode/utf8"

	"github.com/alecthomas/chroma/v2"
	"github.com/alecthomas/chroma/v2/lexers"
)

// Kinds, numbered as the GUI's CSS expects (lgtm's token.Kind).
const (
	Text uint32 = iota
	Comment
	String
	Number
	Keyword
	TypeName
	FnName
	Punct
	Strong
	Emphasis
	Strikethrough // not emitted: chroma has no such token
	ListMark      // not emitted: chroma has no such token
	Heading
)

// maxBytes bounds the work per file. shortcut: larger files show uncoloured,
// raise it if generated files that size need colour.
const maxBytes = 1 << 20

func kindOf(t chroma.TokenType) uint32 {
	switch {
	case t.InCategory(chroma.Comment):
		return Comment
	case t.InSubCategory(chroma.LiteralString):
		return String
	case t.InSubCategory(chroma.LiteralNumber):
		return Number
	case t == chroma.KeywordType || t == chroma.NameClass:
		return TypeName
	case t.InCategory(chroma.Keyword):
		return Keyword
	case t == chroma.NameFunction || t == chroma.NameFunctionMagic:
		return FnName
	case t == chroma.Punctuation || t.InCategory(chroma.Operator):
		return Punct
	case t == chroma.GenericStrong:
		return Strong
	case t == chroma.GenericEmph:
		return Emphasis
	case t == chroma.GenericHeading || t == chroma.GenericSubheading:
		return Heading
	}
	return Text
}

// Lex returns, for each line of text, its [start, len, kind] runs in bytes.
// Nil when the file type is unknown or the text too large.
func Lex(path, text string) [][][3]uint32 {
	lx := lexers.Match(path)
	if lx == nil || len(text) > maxBytes {
		return nil
	}
	// Byte-for-byte stand-ins for invalid UTF-8, so offsets stay offsets into
	// the real line.
	src := text
	if !utf8.ValidString(src) {
		b := []byte(src)
		for i := 0; i < len(b); {
			r, n := utf8.DecodeRune(b[i:])
			if r == utf8.RuneError && n == 1 {
				b[i] = '?'
			}
			i += n
		}
		src = string(b)
	}
	it, err := chroma.Coalesce(lx).Tokenise(nil, src)
	if err != nil {
		return nil
	}
	n := strings.Count(strings.TrimSuffix(text, "\n"), "\n") + 1
	out := make([][][3]uint32, n)
	line, col := 0, 0
	for tok := it(); tok != chroma.EOF; tok = it() {
		k := kindOf(tok.Type)
		v := tok.Value
		for v != "" {
			seg, rest, nl := strings.Cut(v, "\n")
			if seg != "" && k != Text && line < n {
				out[line] = append(out[line], [3]uint32{uint32(col), uint32(len(seg)), k})
			}
			col += len(seg)
			if nl {
				line, col = line+1, 0
			}
			v = rest
		}
	}
	return out
}
