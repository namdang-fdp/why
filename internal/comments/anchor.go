// SPDX-License-Identifier: Apache-2.0

package comments

import (
	"encoding/binary"
	"hash/fnv"
	"sort"
	"strings"
)

// window is how many lines around a line its hash covers: one line alone
// (a `}`, a blank) occurs too often to find anything by.
const window = 5

// CarryLine says where 0-based line of from sits in to, or false when it is
// gone. A ladder: the patience line map, then the exact 5-line window found
// anywhere (a moved block), then the same window with whitespace collapsed
// (a reindent). A line none of them place is stale, never guessed.
func CarryLine(from, to string, line uint32) (uint32, bool) {
	in := interner{}
	a, b := in.lines(from, false), in.lines(to, false)
	if int(line) >= len(a) {
		return 0, false
	}
	if n, ok := lineMap(a, b)[line]; ok {
		return n, true
	}
	if n, ok := nearest(index(b)[windowHash(a, int(line))], line); ok {
		return n, true
	}
	an, bn := in.lines(from, true), in.lines(to, true)
	return nearest(index(bn)[windowHash(an, int(line))], line)
}

type interner map[string]uint32

// lines interns each line of text; a trailing newline does not make an extra line.
func (in interner) lines(text string, norm bool) []uint32 {
	text = strings.TrimSuffix(text, "\n")
	if text == "" {
		return nil
	}
	parts := strings.Split(text, "\n")
	ids := make([]uint32, len(parts))
	for i, l := range parts {
		l = strings.TrimRight(l, "\r")
		if norm {
			l = "\x00" + strings.Join(strings.Fields(l), " ") // own namespace, never equal to an exact line
		}
		id, ok := in[l]
		if !ok {
			id = uint32(len(in))
			in[l] = id
		}
		ids[i] = id
	}
	return ids
}

func windowHash(ids []uint32, line int) uint64 {
	h := fnv.New64a()
	var b [4]byte
	for i := line - window/2; i < line-window/2+window; i++ {
		id := ^uint32(0)
		if i >= 0 && i < len(ids) {
			id = ids[i]
		}
		binary.LittleEndian.PutUint32(b[:], id)
		h.Write(b[:])
	}
	return h.Sum64()
}

func index(ids []uint32) map[uint64][]uint32 {
	m := make(map[uint64][]uint32, len(ids))
	for i := range ids {
		h := windowHash(ids, i)
		m[h] = append(m[h], uint32(i))
	}
	return m
}

func nearest(cands []uint32, to uint32) (uint32, bool) {
	best, delta, ok := uint32(0), ^uint32(0), false
	for _, c := range cands {
		d := c - to
		if to > c {
			d = to - c
		}
		if d < delta {
			best, delta, ok = c, d, true
		}
	}
	return best, ok
}

// lineMap is a patience diff: old line → new line for every line that survived.
func lineMap(a, b []uint32) map[uint32]uint32 {
	out := map[uint32]uint32{}
	var match func(aLo, aHi, bLo, bHi int)
	match = func(aLo, aHi, bLo, bHi int) {
		for aLo < aHi && bLo < bHi && a[aLo] == b[bLo] {
			out[uint32(aLo)] = uint32(bLo)
			aLo, bLo = aLo+1, bLo+1
		}
		for aLo < aHi && bLo < bHi && a[aHi-1] == b[bHi-1] {
			out[uint32(aHi-1)] = uint32(bHi - 1)
			aHi, bHi = aHi-1, bHi-1
		}
		if aLo >= aHi || bLo >= bHi {
			return
		}
		keep := longestIncreasing(uniquePairs(a, b, aLo, aHi, bLo, bHi))
		pa, pb := aLo, bLo
		for _, p := range keep {
			match(pa, p[0], pb, p[1])
			out[uint32(p[0])] = uint32(p[1])
			pa, pb = p[0]+1, p[1]+1
		}
		if len(keep) > 0 {
			match(pa, aHi, pb, bHi)
		}
	}
	match(0, len(a), 0, len(b))
	return out
}

// uniquePairs are the lines that occur exactly once on each side, in a's order.
func uniquePairs(a, b []uint32, aLo, aHi, bLo, bHi int) [][2]int {
	type occ struct{ n, first int }
	ac, bc := map[uint32]occ{}, map[uint32]occ{}
	for i := aLo; i < aHi; i++ {
		o := ac[a[i]]
		if o.n == 0 {
			o.first = i
		}
		o.n++
		ac[a[i]] = o
	}
	for i := bLo; i < bHi; i++ {
		o := bc[b[i]]
		if o.n == 0 {
			o.first = i
		}
		o.n++
		bc[b[i]] = o
	}
	var pairs [][2]int
	for i := aLo; i < aHi; i++ {
		if ac[a[i]].n == 1 {
			if o := bc[a[i]]; o.n == 1 {
				pairs = append(pairs, [2]int{i, o.first})
			}
		}
	}
	return pairs
}

// longestIncreasing keeps the longest run of pairs whose b side also increases.
func longestIncreasing(pairs [][2]int) [][2]int {
	if len(pairs) == 0 {
		return nil
	}
	tails, prev := []int{}, make([]int, len(pairs))
	for i, p := range pairs {
		k := sort.Search(len(tails), func(j int) bool { return pairs[tails[j]][1] >= p[1] })
		prev[i] = -1
		if k > 0 {
			prev[i] = tails[k-1]
		}
		if k == len(tails) {
			tails = append(tails, i)
		} else {
			tails[k] = i
		}
	}
	out := make([][2]int, len(tails))
	for k, cur := len(tails)-1, tails[len(tails)-1]; k >= 0; k-- {
		out[k] = pairs[cur]
		cur = prev[cur]
	}
	return out
}

// LineMap is old line → new line (0-based) for every line of from that survives in to.
func LineMap(from, to string) map[uint32]uint32 {
	in := interner{}
	return lineMap(in.lines(from, false), in.lines(to, false))
}
