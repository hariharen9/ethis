package cli

import (
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	cases := map[string]Options{
		"README.md":                         {Kind: "file", Target: "README.md"},
		"--wait notes.md":                   {Kind: "file", Target: "notes.md"},
		"notes.md --diff --tab":             {Kind: "file", Target: "notes.md", Diff: true, Tab: true},
		"-":                                 {Kind: "stdin"},
		"pr 42":                             {Kind: "pr", Target: "42"},
		"pr":                                {Kind: "pr"},
		"pr #42":                            {Kind: "pr", Target: "42"},
		"issue 7 -R me/app":                 {Kind: "issue", Target: "7", Repo: "me/app"},
		"--repo=me/app issue 7":             {Kind: "issue", Target: "7", Repo: "me/app"},
		"https://github.com/me/app/pull/42": {Kind: "pr", Target: "42", Repo: "me/app"},
		"./pr":                              {Kind: "file", Target: "./pr"},
		"-- --odd.md":                       {Kind: "file", Target: "--odd.md"},
		"--no-open a.md":                    {Kind: "file", Target: "a.md", NoOpen: true},
		"--read a.md":                       {Kind: "file", Target: "a.md", Read: true},
		"--read --raw a.md":                 {Kind: "file", Target: "a.md", Read: true, Raw: true},
		"--line 42 a.md":                    {Kind: "file", Target: "a.md", Line: 42},
		"main.go:42:10":                     {Kind: "file", Target: "main.go", Line: 42, Col: 10},
		"about":                             {About: true},
		"--about":                           {About: true},
	}
	for in, want := range cases {
		got, err := Parse(strings.Fields(in))
		if err != nil || got != want {
			t.Errorf("%s: %+v %v", in, got, err)
		}
	}
	for _, bad := range []string{"--nope a.md", "a.md b.md", "issue", "pr abc", "issue 1 -R", "a.md -R me/app", "--line 0 a.md", "--line abc a.md"} {
		if got, err := Parse(strings.Fields(bad)); err == nil {
			t.Errorf("%s should be refused, got %+v", bad, got)
		}
	}
}
