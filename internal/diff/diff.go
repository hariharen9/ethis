// Package diff writes unified diffs that git can apply.
package diff

import (
	"fmt"
	"strings"
)

const context = 3

type op struct {
	kind byte // ' ', '-' or '+'
	line string
}

func split(s string) []string {
	if s == "" {
		return nil
	}
	lines := strings.SplitAfter(s, "\n")
	if lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

// edits finds a shortest edit script with Myers' algorithm.
func edits(a, b []string) []op {
	n, m := len(a), len(b)
	head := 0
	for head < n && head < m && a[head] == b[head] {
		head++
	}
	tail := 0
	for tail < n-head && tail < m-head && a[n-1-tail] == b[m-1-tail] {
		tail++
	}
	x, y := a[head:n-tail], b[head:m-tail]
	size := len(x) + len(y)
	v := make([]int, 2*size+2)
	var trace [][]int
search:
	for d := 0; d <= size; d++ {
		trace = append(trace, append([]int(nil), v...))
		for k := -d; k <= d; k += 2 {
			i := 0
			if k == -d || (k != d && v[size+k-1] < v[size+k+1]) {
				i = v[size+k+1]
			} else {
				i = v[size+k-1] + 1
			}
			j := i - k
			for i < len(x) && j < len(y) && x[i] == y[j] {
				i, j = i+1, j+1
			}
			v[size+k] = i
			if i >= len(x) && j >= len(y) {
				break search
			}
		}
	}
	var back []op
	i, j := len(x), len(y)
	for d := len(trace) - 1; d >= 0 && (i > 0 || j > 0); d-- {
		v, k := trace[d], i-j
		pk := k - 1
		if k == -d || (k != d && v[size+k-1] < v[size+k+1]) {
			pk = k + 1
		}
		pi := 0
		if d > 0 {
			pi = v[size+pk]
		}
		pj := pi - pk
		for i > 0 && j > 0 && (d == 0 || (i > pi && j > pj)) {
			back = append(back, op{' ', x[i-1]})
			i, j = i-1, j-1
		}
		if d == 0 {
			break
		}
		if i > pi {
			back = append(back, op{'-', x[i-1]})
		} else if j > pj {
			back = append(back, op{'+', y[j-1]})
		}
		i, j = pi, pj
	}
	out := make([]op, 0, n+m)
	for _, l := range a[:head] {
		out = append(out, op{' ', l})
	}
	for i := len(back) - 1; i >= 0; i-- {
		out = append(out, back[i])
	}
	for _, l := range a[n-tail:] {
		out = append(out, op{' ', l})
	}
	return out
}

// Unified returns the difference between two texts, or "" when they are the same.
func Unified(name, before, after string) string {
	if before == after {
		return ""
	}
	ops := edits(split(before), split(after))
	var out strings.Builder
	fmt.Fprintf(&out, "--- a/%s\n+++ b/%s\n", name, name)
	aLine, bLine := 1, 1
	for i := 0; i < len(ops); {
		if ops[i].kind == ' ' {
			i, aLine, bLine = i+1, aLine+1, bLine+1
			continue
		}
		start := max(0, i-context)
		end, quiet := i, 0
		for j := i; j < len(ops) && quiet <= 2*context; j++ {
			if ops[j].kind == ' ' {
				quiet++
			} else {
				quiet, end = 0, j+1
			}
		}
		stop := min(len(ops), end+context)
		aStart, bStart := aLine-(i-start), bLine-(i-start)
		aCount, bCount := 0, 0
		var body strings.Builder
		for _, o := range ops[start:stop] {
			if o.kind != '+' {
				aCount++
			}
			if o.kind != '-' {
				bCount++
			}
			body.WriteByte(o.kind)
			body.WriteString(o.line)
			if !strings.HasSuffix(o.line, "\n") {
				body.WriteString("\n\\ No newline at end of file\n")
			}
		}
		if aCount == 0 {
			aStart--
		}
		if bCount == 0 {
			bStart--
		}
		fmt.Fprintf(&out, "@@ -%s +%s @@\n%s", span(aStart, aCount), span(bStart, bCount), body.String())
		for ; i < stop; i++ {
			if ops[i].kind != '+' {
				aLine++
			}
			if ops[i].kind != '-' {
				bLine++
			}
		}
	}
	return out.String()
}

// Stats counts lines added and removed between two texts.
func Stats(before, after string) (added, removed int) {
	if before == after {
		return 0, 0
	}
	for _, o := range edits(split(before), split(after)) {
		switch o.kind {
		case '+':
			added++
		case '-':
			removed++
		}
	}
	return added, removed
}

func span(start, count int) string {
	if count == 1 {
		return fmt.Sprint(start)
	}
	return fmt.Sprintf("%d,%d", start, count)
}
