// Package source reads and writes the documents ethis can edit.
package source

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// ErrEncoding means the text would be damaged by a round trip through the editor.
var ErrEncoding = errors.New("this file is not UTF-8 text, so ethis could not save it back safely. Convert it to UTF-8 first")

// Info describes a document to the page.
type Info struct {
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Place     string `json:"place"`
	Number    int    `json:"number,omitempty"`
	URL       string `json:"url,omitempty"`
	IsNew     bool   `json:"isNew"`
	Raw       bool   `json:"raw"`
	ForceRaw  bool   `json:"forceRaw,omitempty"`
	ReadOnly  bool   `json:"readOnly,omitempty"`
	Line      int    `json:"line,omitempty"`
	Col       int    `json:"col,omitempty"`
	Breaks    bool   `json:"breaks"`
	CanImages bool   `json:"canImages"`
	Preview   string `json:"preview,omitempty"`
}

// Source is somewhere a document lives.
type Source interface {
	Info() Info
	Load() ([]byte, error)
	// Save writes the text and returns what is stored now.
	Save([]byte) ([]byte, error)
}

/* ---------- files ---------- */

// File is a document on disk.
type File struct {
	Path string // real path, with links followed
	info Info
}

var (
	markdown = []string{".md", ".markdown", ".mdx", ".mdown", ".mkd", ".mkdn", ".mdc", ".qmd"}
	ghTemp   = regexp.MustCompile(`^\d+\.md$`)
)

func readmeIn(dir string) string {
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if !e.IsDir() && strings.EqualFold(e.Name(), "readme.md") {
			return filepath.Join(dir, e.Name())
		}
	}
	return ""
}

// OpenFile prepares a file for editing. A folder opens its README.md.
func OpenFile(path string) (*File, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	st, err := os.Stat(path)
	if err == nil && st.IsDir() {
		readme := readmeIn(path)
		if readme == "" {
			return nil, fmt.Errorf("%s is a folder without a README.md. Name a file, for example: ethis %s", path, filepath.Join(path, "README.md"))
		}
		path = readme
	}
	isNew := errors.Is(err, fs.ErrNotExist)
	if err != nil && !isNew {
		return nil, err
	}
	if isNew {
		if _, err := os.Stat(filepath.Dir(path)); err != nil {
			return nil, fmt.Errorf("the folder %s does not exist", filepath.Dir(path))
		}
	}
	name := filepath.Base(path)
	if real, err := filepath.EvalSymlinks(path); err == nil {
		path = real
	}
	place := filepath.Dir(path)
	if home, err := os.UserHomeDir(); err == nil {
		if rel, err := filepath.Rel(home, place); err == nil && !strings.HasPrefix(rel, "..") {
			place = filepath.Join("~", rel)
		}
	}
	return &File{Path: path, info: Info{
		Kind: "file", Name: name, Place: place, IsNew: isNew, CanImages: true,
		// Commit messages use "#" for comments, so drawing them as headings would mislead.
		Raw: !slices.Contains(markdown, strings.ToLower(filepath.Ext(name))),
		// gh hands its editor a temporary file; GitHub shows every newline in those as a line break.
		Breaks: ghTemp.MatchString(name),
	}}, nil
}

func (f *File) Info() Info { return f.info }

func (f *File) Load() ([]byte, error) {
	b, err := os.ReadFile(f.Path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !utf8.Valid(b) || bytes.IndexByte(b, 0) >= 0 {
		return nil, ErrEncoding
	}
	return b, nil
}

// Save replaces the file in one step, so a crash cannot leave half of it.
func (f *File) Save(b []byte) ([]byte, error) {
	mode := fs.FileMode(0o644)
	st, err := os.Stat(f.Path)
	if err == nil {
		mode = st.Mode().Perm()
		if mode&0o200 == 0 {
			return nil, fmt.Errorf("%s is read-only", f.info.Name)
		}
	}
	tmp, err := os.CreateTemp(filepath.Dir(f.Path), ".ethis-*")
	if err != nil {
		// The folder may be read-only while the file itself is not.
		return b, os.WriteFile(f.Path, b, mode)
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(b)
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return nil, err
	}
	os.Chmod(tmp.Name(), mode)
	if err := os.Rename(tmp.Name(), f.Path); err != nil {
		// On Windows another program can hold the file open and block the swap.
		if err := os.WriteFile(f.Path, b, mode); err != nil {
			return nil, err
		}
	}
	f.info.IsNew = false
	return b, nil
}

/* ---------- standard input ---------- */

// Pipe is text that arrived on standard input.
type Pipe struct{ Text []byte }

func (p *Pipe) Info() Info { return Info{Kind: "stdin", Name: "Piped text"} }
func (p *Pipe) Load() ([]byte, error) {
	if !utf8.Valid(p.Text) {
		return nil, ErrEncoding
	}
	return p.Text, nil
}
func (p *Pipe) Save(b []byte) ([]byte, error) { p.Text = b; return b, nil }

/* ---------- GitHub ---------- */

// GitHub is the description of a pull request or issue, reached through the gh command.
type GitHub struct {
	kind, number, repo string
	info               Info
}

var githubURL = regexp.MustCompile(`^https?://github\.com/([^/\s]+/[^/\s]+)/(pull|issues)/(\d+)(?:[/?#].*)?$`)

// ParseURL reads a link to a pull request or issue.
func ParseURL(s string) (kind, number, repo string, ok bool) {
	m := githubURL.FindStringSubmatch(s)
	if m == nil {
		return "", "", "", false
	}
	kind = "issue"
	if m[2] == "pull" {
		kind = "pr"
	}
	return kind, m[3], m[1], true
}

func gh(stdin []byte, args ...string) ([]byte, error) {
	path, err := exec.LookPath("gh")
	if err != nil {
		return nil, errors.New("editing GitHub descriptions needs the GitHub CLI. Install it from https://cli.github.com, then run: gh auth login")
	}
	cmd := exec.Command(path, args...)
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var out, errs bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errs
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(errs.String()); msg != "" {
			return nil, fmt.Errorf("gh: %s", msg)
		}
		return nil, fmt.Errorf("gh: %w", err)
	}
	return out.Bytes(), nil
}

// OpenGitHub looks up a description. An empty number means the pull request of the current branch.
func OpenGitHub(kind, number, repo string) (*GitHub, error) {
	g := &GitHub{kind: kind, number: number, repo: repo}
	v, err := g.view()
	if err != nil {
		return nil, err
	}
	g.number = strconv.Itoa(v.Number)
	_, _, place, _ := ParseURL(v.URL)
	g.info = Info{Kind: kind, Name: v.Title, Place: place, Number: v.Number, URL: v.URL, Breaks: true}
	return g, nil
}

type view struct {
	Number           int
	Title, Body, URL string
}

func (g *GitHub) args(verb string, more ...string) []string {
	args := []string{g.kind, verb}
	if g.number != "" {
		args = append(args, g.number)
	}
	if g.repo != "" {
		args = append(args, "--repo", g.repo)
	}
	return append(args, more...)
}

func (g *GitHub) view() (view, error) {
	var v view
	out, err := gh(nil, g.args("view", "--json", "number,title,body,url")...)
	if err != nil {
		return v, err
	}
	return v, json.Unmarshal(out, &v)
}

func (g *GitHub) Info() Info { return g.info }

func (g *GitHub) Load() ([]byte, error) {
	v, err := g.view()
	return []byte(v.Body), err
}

func (g *GitHub) Save(b []byte) ([]byte, error) {
	if _, err := gh(b, g.args("edit", "--body-file", "-")...); err != nil {
		return nil, err
	}
	// Read it back, in case GitHub stored something slightly different.
	return g.Load()
}
