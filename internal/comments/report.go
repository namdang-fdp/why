// SPDX-License-Identifier: Apache-2.0

package comments

import (
	"fmt"
	"slices"
	"strings"
)

// Render is review number n as markdown: open and stale comments grouped by
// file (first-appearance order), ordered by line then id within each file.
// Sent ones stay out so nothing is asked twice.
func Render(s *Store, n int) ([]byte, int) {
	var b strings.Builder
	fmt.Fprintf(&b, "# Review %d\n", n)
	var paths []string
	byPath := map[string][]Comment{}
	for _, c := range s.list {
		if c.State == Sent {
			continue
		}
		if _, ok := byPath[c.Path]; !ok {
			paths = append(paths, c.Path)
		}
		byPath[c.Path] = append(byPath[c.Path], c)
	}
	total := 0
	for _, p := range paths {
		fmt.Fprintf(&b, "\n## %s\n", p)
		cs := byPath[p]
		slices.SortStableFunc(cs, func(x, y Comment) int {
			if x.Line != y.Line {
				return int(x.Line) - int(y.Line)
			}
			return int(x.ID) - int(y.ID)
		})
		for _, c := range cs {
			if c.Span > 1 {
				fmt.Fprintf(&b, "\n- **line %d-%d**", c.Line, c.Line+c.Span-1)
			} else {
				fmt.Fprintf(&b, "\n- **line %d**", c.Line)
			}
			if c.Removed {
				b.WriteString(" _(about code removed in this hunk)_")
			}
			if c.State == Stale {
				b.WriteString(" _(stale - the line this was written against has gone)_")
			}
			b.WriteString("\n\n")
			for _, l := range strings.Split(c.Body, "\n") {
				fmt.Fprintf(&b, "  > %s\n", l)
			}
			total++
		}
	}
	if total == 0 {
		b.WriteString("\nNo open comments.\n")
	}
	return []byte(b.String()), total
}
