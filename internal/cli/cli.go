// Package cli reads the command line.
package cli

import (
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"

	"github.com/hariharen9/ethis/internal/source"
)

// Options is what the person asked for.
type Options struct {
	Kind    string // file, stdin, pr or issue
	Target  string
	Repo    string
	Diff    bool
	Tab     bool
	NoOpen  bool
	Read    bool
	Raw     bool
	Line    int
	Col     int
	About   bool
	Help    bool
	Version bool
}

var pathLineRe = regexp.MustCompile(`^(.+?):(\d+)(?::(\d+))?$`)

// Help is the text of ethis --help.
const Help = `Edit any text file cleanly from the terminal. Only what you touch changes.

Usage
  ethis main.go              Edit a code, config, or text file
  ethis main.go:42           Open straight to line 42 (or main.go:42:10)
  ethis README.md            Edit Markdown like a document
  ethis data.csv             Edit CSV/TSV as a minimal-diff table
  ethis .env                 Edit env/ini/properties with secrets masked
  ethis app.log              View & filter logs with level highlighting
  ethis page.html            Edit HTML/SVG with sandboxed live preview
  ethis                      Edit the README.md in this folder
  ethis pr 42                Edit a pull request description (needs gh)
  ethis pr                   ...of the current branch
  ethis issue 17             Edit an issue description
  ethis <GitHub link>        Edit the pull request or issue at that address
  some-command | ethis -     Edit piped text and print the result
  ethis about                About ethis and its creator

Options
  --read                     Open read-only (browse, filter, and search safely)
  --raw                      Open as plain text, skipping rich/table/preview mode
  --line, -l <n>             Jump to line n on open (or use file:line[:col])
  --diff                     Print what you changed as a unified diff
  --tab                      Use a tab in your default browser, not a window
  --no-open                  Print the address and let you open it
  -R, --repo owner/name      Repository for pr and issue
  --about                    About ethis and its creator
  -v, --version              Print version
  -h, --help                 Show this help

Use it as your editor
  gh config set editor ethis
  git config --global core.editor ethis

Exit codes
  0  Saved, unchanged, or closed in --read mode
  1  Closed with edits discarded or left unsaved
  2  Could not run
`

// Parse reads the arguments after the program name.
func Parse(args []string) (Options, error) {
	var o Options
	var words []string
	literal := false
	for i := 0; i < len(args); i++ {
		a := args[i]
		if literal || a == "-" || !strings.HasPrefix(a, "-") {
			words = append(words, a)
			continue
		}
		name, value, has := strings.Cut(a, "=")
		switch name {
		case "--":
			literal = true
		case "--wait", "-w": // Always waits; accepted so it works like other editors.
		case "--diff":
			o.Diff = true
		case "--tab":
			o.Tab = true
		case "--no-open":
			o.NoOpen = true
		case "--read":
			o.Read = true
		case "--raw":
			o.Raw = true
		case "--line", "-l":
			if !has {
				if i++; i >= len(args) {
					return o, fmt.Errorf("%s needs a line number, for example: %s 42", name, name)
				}
				value = args[i]
			}
			n, err := strconv.Atoi(value)
			if err != nil || n < 1 {
				return o, fmt.Errorf("%q is not a positive line number", value)
			}
			o.Line = n
		case "--about":
			o.About = true
		case "--help", "-h":
			o.Help = true
		case "--version", "-v":
			o.Version = true
		case "--repo", "-R":
			if !has {
				if i++; i >= len(args) {
					return o, fmt.Errorf("%s needs a repository, for example: %s owner/name", name, name)
				}
				value = args[i]
			}
			o.Repo = value
		default:
			return o, fmt.Errorf("unknown option %s. See ethis --help", a)
		}
	}
	if o.Help || o.Version || o.About {
		return o, nil
	}
	switch {
	case len(words) == 0:
		o.Kind, o.Target = "file", "."
	case !literal && words[0] == "-":
		o.Kind = "stdin"
		words = words[1:]
	case !literal && words[0] == "about" && len(words) == 1:
		if _, err := os.Stat("about"); err != nil {
			o.About = true
			return o, nil
		}
		o.Kind, o.Target = "file", "about"
		words = words[1:]
	case !literal && (words[0] == "pr" || words[0] == "issue"):
		o.Kind = words[0]
		words = words[1:]
		if len(words) > 0 {
			o.Target = strings.TrimPrefix(words[0], "#")
			if _, err := strconv.Atoi(o.Target); err != nil {
				return o, fmt.Errorf("%q is not a number. For a file named %q, write ./%s", words[0], o.Kind, o.Kind)
			}
			words = words[1:]
		} else if o.Kind == "issue" {
			return o, errors.New("which issue? For example: ethis issue 17")
		}
	default:
		o.Kind, o.Target = "file", words[0]
		if kind, number, repo, ok := source.ParseURL(words[0]); ok {
			o.Kind, o.Target, o.Repo = kind, number, repo
		} else if m := pathLineRe.FindStringSubmatch(words[0]); m != nil && o.Line == 0 {
			if _, err := os.Stat(words[0]); err != nil {
				o.Target = m[1]
				o.Line, _ = strconv.Atoi(m[2])
				if m[3] != "" {
					o.Col, _ = strconv.Atoi(m[3])
				}
			}
		}
		words = words[1:]
	}
	if len(words) > 0 {
		return o, errors.New("ethis edits one document at a time")
	}
	if o.Repo != "" && (o.Kind == "file" || o.Kind == "stdin") {
		return o, errors.New("--repo only applies to pr and issue")
	}
	return o, nil
}
