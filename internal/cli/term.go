package cli

import (
	"fmt"
	"io"
	"os"
	"strings"
	"time"
)

// ANSI palette tuned to ethis's proofreading theme (non-photo blue accent).
const (
	ansiReset = "\x1b[0m"
	ansiBold  = "\x1b[1m"
	ansiDim   = "\x1b[2m"
	ansiBlue  = "\x1b[38;2;43;149;184m"
	ansiGreen = "\x1b[38;2;45;154;107m"
	ansiAmber = "\x1b[38;2;209;138;36m"
	ansiRed   = "\x1b[38;2;201;75;75m"
	ansiMuted = "\x1b[38;2;133;148;161m"
)

// Logger writes clean status messages to stderr (styled for interactive TTYs, plain for pipes/agents).
type Logger struct {
	w     io.Writer
	color bool
}

// NewLogger creates a logger targeting f, automatically detecting TTY and NO_COLOR.
func NewLogger(f *os.File) *Logger {
	return &Logger{w: f, color: useColor(f)}
}

func useColor(f *os.File) bool {
	if os.Getenv("NO_COLOR") != "" || os.Getenv("TERM") == "dumb" {
		return false
	}
	if os.Getenv("FORCE_COLOR") != "" {
		return true
	}
	st, err := f.Stat()
	return err == nil && (st.Mode()&os.ModeCharDevice) != 0
}

func (l *Logger) paint(s string, codes ...string) string {
	if !l.color || s == "" {
		return s
	}
	return strings.Join(codes, "") + s + ansiReset
}

func (l *Logger) line(format string, args ...any) {
	fmt.Fprintf(l.w, format+"\n", args...)
}

// FormatDuration renders a compact human duration such as "4s" or "2m 12s".
func FormatDuration(d time.Duration) string {
	if d < time.Second {
		return fmt.Sprintf("%dms", max(1, d.Milliseconds()))
	}
	s := int(d.Round(time.Second).Seconds())
	if s < 60 {
		return fmt.Sprintf("%ds", s)
	}
	m, rem := s/60, s%60
	if rem == 0 {
		return fmt.Sprintf("%dm", m)
	}
	return fmt.Sprintf("%dm %ds", m, rem)
}

// Opening logs the start of an editing session.
func (l *Logger) Opening(name, place, kind string, number int, url string, noOpen, readOnly bool, openErr error) {
	target := name
	if number > 0 {
		label := "PR"
		if kind == "issue" {
			label = "Issue"
		}
		target = fmt.Sprintf("%s #%d · %s", label, number, name)
	}
	if !l.color {
		mode := ""
		if readOnly {
			mode = " (read-only)"
		}
		if noOpen {
			l.line("Open this to edit %s%s:\n%s", target, mode, url)
		} else if openErr != nil {
			l.line("ethis could not open a browser. Open this yourself:\n%s", url)
		} else if readOnly {
			l.line("Viewing %s (read-only). Close the editor to come back here.", target)
		} else {
			l.line("Editing %s. Close the editor to come back here.", target)
		}
		return
	}

	top := l.paint("╭", ansiMuted) + " " + l.paint("ethis", ansiBold, ansiBlue) + " " + l.paint("·", ansiMuted) + " " + l.paint(target, ansiBold)
	if place != "" {
		top += "  " + l.paint(place, ansiMuted)
	}
	if readOnly {
		top += "  " + l.paint("[read-only]", ansiAmber)
	}
	l.line("%s", top)
	if noOpen {
		l.line("%s %s", l.paint("│", ansiMuted), l.paint(url, ansiBlue))
	} else if openErr != nil {
		l.line("%s %s", l.paint("│", ansiMuted), l.paint("Could not launch browser — open manually:", ansiAmber))
		l.line("%s %s", l.paint("│", ansiMuted), l.paint(url, ansiBlue))
	}
	hint := "Waiting for editor · Ctrl+C to cancel"
	if readOnly {
		hint = "Read-only · Close the window to return"
	}
	l.line("%s %s", l.paint("╰", ansiMuted), l.paint(hint, ansiMuted))
}

// Closed logs a completed read-only session.
func (l *Logger) Closed(name string, elapsed time.Duration) {
	if !l.color {
		l.line("Closed %s.", name)
		return
	}
	l.line("%s  %s  %s",
		l.paint("·", ansiBold, ansiMuted),
		l.paint("Closed", ansiMuted),
		l.paint(name+" · "+FormatDuration(elapsed), ansiDim),
	)
}

// Saved logs a completed session with changes saved.
func (l *Logger) Saved(name string, added, removed int, elapsed time.Duration) {
	if !l.color {
		l.line("Saved %s.", name)
		return
	}
	parts := []string{
		l.paint("✓", ansiBold, ansiGreen),
		l.paint("Saved", ansiBold),
		name,
	}
	if added > 0 || removed > 0 {
		var delta []string
		if added > 0 {
			delta = append(delta, l.paint(fmt.Sprintf("+%d", added), ansiGreen))
		}
		if removed > 0 {
			delta = append(delta, l.paint(fmt.Sprintf("-%d", removed), ansiRed))
		}
		parts = append(parts, " "+strings.Join(delta, " "))
	}
	parts = append(parts, l.paint(FormatDuration(elapsed), ansiMuted))
	l.line("%s", strings.Join(parts, "  "))
}

// Unchanged logs a completed session where nothing was modified.
func (l *Logger) Unchanged(name string, elapsed time.Duration) {
	if !l.color {
		l.line("No changes.")
		return
	}
	l.line("%s  %s  %s",
		l.paint("·", ansiBold, ansiMuted),
		l.paint("No changes", ansiMuted),
		l.paint(name+" · "+FormatDuration(elapsed), ansiDim),
	)
}

// Discarded logs when the user explicitly discarded unsaved edits.
func (l *Logger) Discarded(name string) {
	if !l.color {
		l.line("Discarded your unsaved edits.")
		return
	}
	l.line("%s  %s  %s",
		l.paint("×", ansiBold, ansiAmber),
		l.paint("Discarded unsaved edits", ansiAmber),
		l.paint(name, ansiMuted),
	)
}

// Recovery logs where unsaved edits were preserved. Keeps "kept in <path>" for scripts and tests.
func (l *Logger) Recovery(path string) {
	if !l.color {
		l.line("Closed without saving. Your edits are kept in %s", path)
		return
	}
	l.line("%s  %s",
		l.paint("!", ansiBold, ansiAmber),
		l.paint("Closed without saving · edits kept in ", ansiAmber)+l.paint(path, ansiBold),
	)
}

// Lost logs unsaved edits directly to stderr when recovery disk write failed.
func (l *Logger) Lost(text string) {
	if !l.color {
		l.line("Closed without saving, and your edits could not be written to disk. Here they are:\n\n%s", text)
		return
	}
	l.line("%s  %s\n\n%s",
		l.paint("!", ansiBold, ansiRed),
		l.paint("Closed without saving (could not write recovery file). Your edits:", ansiRed),
		text,
	)
}

// Error logs a fatal CLI error.
func (l *Logger) Error(err error) {
	if !l.color {
		l.line("ethis: %v", err)
		return
	}
	l.line("%s  %s %v",
		l.paint("×", ansiBold, ansiRed),
		l.paint("ethis:", ansiBold, ansiRed),
		err,
	)
}

// About prints information about ethis and its creator.
func (l *Logger) About(version string) {
	if !l.color {
		fmt.Printf(`ethis v%s
Edit any text file cleanly from the terminal. Only what you touch changes.

Single-file focus — never an IDE:
  • Rich Markdown pages, diagrams, formulas, and tables
  • Syntax-highlighted code for 100+ languages with outline & folding
  • Minimal-diff CSV/TSV tables, JSON/YAML lint, secret-safe .env editor
  • Log level highlighting & filter, sandboxed HTML/SVG preview
  • Byte-exact round-trips: BOM, mixed line endings, final newline

Creator   Hariharen  (https://hariharen.space)
Source    https://github.com/hariharen9/ethis
License   MIT
`, version)
		return
	}
	p := l.paint
	fmt.Println(p("╭", ansiMuted) + " " + p("ethis", ansiBold, ansiBlue) + " " + p("v"+version, ansiMuted))
	fmt.Println(p("│", ansiMuted) + " Edit any text file cleanly from the terminal.")
	fmt.Println(p("│", ansiMuted) + " " + p("Only what you touch changes. Never competes with an IDE.", ansiDim))
	fmt.Println(p("│", ansiMuted))
	fmt.Println(p("│", ansiMuted) + " " + p("Modes", ansiBold))
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " Markdown  rich page, tables, math, diagrams, callouts")
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " Code      100+ languages, outline, folding, bracket match")
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " CSV/TSV   minimal-diff editable table view")
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " JSON/YAML inline syntax errors & optional Format")
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " .env/.ini secret masking, reveal & copy controls")
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " .log      timestamp/level highlight & filter bar")
	fmt.Println(p("│", ansiMuted) + "   " + p("•", ansiBlue) + " HTML/SVG  sandboxed live preview")
	fmt.Println(p("│", ansiMuted))
	fmt.Println(p("│", ansiMuted) + " " + p("Creator", ansiBold) + "   Hariharen  " + p("https://hariharen.space", ansiBlue))
	fmt.Println(p("│", ansiMuted) + " " + p("Source", ansiBold) + "    " + p("https://github.com/hariharen9/ethis", ansiBlue))
	fmt.Println(p("╰", ansiMuted) + " " + p("License", ansiBold) + "   MIT")
}
