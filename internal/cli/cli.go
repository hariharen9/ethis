// Package cli reads the command line.
package cli

import (
	"errors"
	"fmt"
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
	Help    bool
	Version bool
}

// Help is the text of ethis --help.
const Help = `Edit any text file cleanly from the terminal. Only what you touch changes.

  ethis file.go           Edit a code, config, or text file
  ethis README.md         Edit Markdown like a document
  ethis                   Edit the README.md in this folder
  ethis pr 42             Edit a pull request description (needs gh)
  ethis pr                ...of the current branch
  ethis issue 17          Edit an issue description
  ethis <GitHub link>     Edit the pull request or issue at that address
  some-command | ethis -  Edit piped text and print the result

Options
  --diff                  Print what you changed as a diff
  --tab                   Use a tab in your default browser, not a window
  --no-open               Print the address and let you open it
  -R, --repo owner/name   Repository for pr and issue
  --version, --help

Use it as your editor
  gh config set editor ethis
  git config --global core.editor ethis

Exit code: 0 saved or unchanged, 1 closed with edits unsaved, 2 could not run.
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
	if o.Help || o.Version {
		return o, nil
	}
	switch {
	case len(words) == 0:
		o.Kind, o.Target = "file", "."
	case !literal && words[0] == "-":
		o.Kind = "stdin"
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
