package source

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func write(t *testing.T, name, text string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestFileRoundTripsExactly(t *testing.T) {
	text := "\ufeffa\r\nb\nc"
	p := write(t, "a.md", text)
	f, err := OpenFile(p)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := f.Load()
	if string(got) != text {
		t.Fatalf("got %q", got)
	}
	if _, err := f.Save([]byte("x\r\n")); err != nil {
		t.Fatal(err)
	}
	now, _ := os.ReadFile(p)
	if string(now) != "x\r\n" {
		t.Fatalf("got %q", now)
	}
	left, _ := os.ReadDir(filepath.Dir(p))
	if len(left) != 1 {
		t.Fatalf("temporary files left behind: %v", left)
	}
}

func TestRefusesTextItCouldNotSaveSafely(t *testing.T) {
	for _, bad := range []string{"caf\xe9", "\xff\xfeh\x00i\x00"} {
		f, err := OpenFile(write(t, "a.md", bad))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Load(); !errors.Is(err, ErrEncoding) {
			t.Errorf("%q: got %v", bad, err)
		}
	}
}

func TestNewFileIsOnlyCreatedOnSave(t *testing.T) {
	p := filepath.Join(t.TempDir(), "new.md")
	f, err := OpenFile(p)
	if err != nil || !f.Info().IsNew {
		t.Fatalf("%v %+v", err, f)
	}
	f.Load()
	if _, err := os.Stat(p); err == nil {
		t.Fatal("created too early")
	}
	f.Save([]byte("hi"))
	if b, _ := os.ReadFile(p); string(b) != "hi" {
		t.Fatalf("got %q", b)
	}
	if _, err := OpenFile(filepath.Join(t.TempDir(), "nope", "x.md")); err == nil {
		t.Fatal("a missing folder should be an error")
	}
}

func TestFolderOpensItsReadme(t *testing.T) {
	p := write(t, "ReadMe.md", "x")
	f, err := OpenFile(filepath.Dir(p))
	if err != nil || !strings.EqualFold(f.Info().Name, "readme.md") {
		t.Fatalf("%v", err)
	}
	if _, err := OpenFile(t.TempDir()); err == nil {
		t.Fatal("an empty folder should be an error")
	}
}

func TestKeepsLinksAndPermissions(t *testing.T) {
	p := write(t, "real.md", "x")
	link := filepath.Join(filepath.Dir(p), "link.md")
	if err := os.Symlink(p, link); err != nil {
		t.Skip("symlinks need extra rights on this machine")
	}
	if runtime.GOOS != "windows" {
		os.Chmod(p, 0o600)
	}
	f, _ := OpenFile(link)
	f.Load()
	if _, err := f.Save([]byte("y")); err != nil {
		t.Fatal(err)
	}
	if st, _ := os.Lstat(link); st.Mode()&os.ModeSymlink == 0 {
		t.Fatal("the link was replaced by a file")
	}
	if b, _ := os.ReadFile(p); string(b) != "y" {
		t.Fatalf("got %q", b)
	}
}

func TestHowFilesOpen(t *testing.T) {
	for name, raw := range map[string]bool{"README.md": false, "notes.markdown": false, "COMMIT_EDITMSG": true, "a.txt": true, "LICENSE": true} {
		f, _ := OpenFile(write(t, name, "x"))
		if f.Info().Raw != raw {
			t.Errorf("%s: raw = %v", name, f.Info().Raw)
		}
	}
}

func fakeGH(t *testing.T) string {
	t.Helper()
	bin, dir := t.TempDir(), t.TempDir()
	exe := filepath.Join(bin, "gh")
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	if out, err := exec.Command("go", "build", "-o", exe, "../../testdata/fakegh").CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("FAKE_GH_DIR", dir)
	return dir
}

func TestGitHubDescriptions(t *testing.T) {
	dir := fakeGH(t)
	os.WriteFile(filepath.Join(dir, "pr42"), []byte("one\r\ntwo\r\n"), 0o644)
	os.WriteFile(filepath.Join(dir, "issue9"), []byte("bug"), 0o644)

	pr, err := OpenGitHub("pr", "42", "me/app")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := pr.Load()
	in := pr.Info()
	if string(body) != "one\r\ntwo\r\n" || in.Name != "Add <thing>" || in.Place != "me/app" || in.Number != 42 || !in.Breaks {
		t.Fatalf("%q %+v", body, in)
	}
	if got, err := pr.Save([]byte("- `x` \"q\" $HOME\r\n")); err != nil || string(got) != "- `x` \"q\" $HOME\r\n" {
		t.Fatalf("%q %v", got, err)
	}
	log, _ := os.ReadFile(filepath.Join(dir, "log"))
	if !strings.Contains(string(log), "pr edit 42 --repo me/app --body-file -") {
		t.Fatalf("log:\n%s", log)
	}

	if _, err := OpenGitHub("issue", "9", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenGitHub("pr", "404", ""); err == nil || !strings.Contains(err.Error(), "Could not resolve") {
		t.Fatalf("got %v", err)
	}
}

func TestReadsGitHubLinks(t *testing.T) {
	kind, number, repo, ok := ParseURL("https://github.com/me/app/pull/42/files?x=1#y")
	if !ok || kind != "pr" || number != "42" || repo != "me/app" {
		t.Fatal(kind, number, repo, ok)
	}
	if k, _, _, ok := ParseURL("https://github.com/me/app/issues/3"); !ok || k != "issue" {
		t.Fatal(k, ok)
	}
	if _, _, _, ok := ParseURL("https://github.com/me/app"); ok {
		t.Fatal("a repository is not a description")
	}
}
