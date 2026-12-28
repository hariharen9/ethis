package diff

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestSameTextHasNoDiff(t *testing.T) {
	if got := Unified("a.md", "x\r\ny", "x\r\ny"); got != "" {
		t.Fatalf("got %q", got)
	}
}

func TestShowsOnlyTheChangedLineWithContext(t *testing.T) {
	want := "--- a/f.md\n+++ b/f.md\n@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+five\n 6\n 7\n 8\n"
	if got := Unified("f.md", "1\n2\n3\n4\n5\n6\n7\n8\n9\n", "1\n2\n3\n4\nfive\n6\n7\n8\n9\n"); got != want {
		t.Fatalf("got:\n%s", got)
	}
}

// Git is the judge: every diff must apply cleanly and give exactly the new text.
func TestGitCanApplyEveryDiff(t *testing.T) {
	cases := [][2]string{
		{"a\nb\nc\n", "a\nB\nc\n"}, {"a\n", "a"}, {"a", "a\n"}, {"", "new\n"}, {"old\n", ""},
		{"a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n"}, {"1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n", "0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n12\n"},
		{"x\nx\nx\n", "x\nx\nx\nx\n"},
	}
	for _, c := range cases {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "f.md"), []byte(c[0]), 0o644)
		os.WriteFile(filepath.Join(dir, "p.diff"), []byte(Unified("f.md", c[0], c[1])), 0o644)
		cmd := exec.Command("git", "-c", "core.autocrlf=false", "apply", "--unidiff-zero", "--whitespace=nowarn", "p.diff")
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_CEILING_DIRECTORIES="+filepath.Dir(dir))
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Errorf("%q -> %q: %v\n%s", c[0], c[1], err, out)
			continue
		}
		got, _ := os.ReadFile(filepath.Join(dir, "f.md"))
		if string(got) != c[1] {
			t.Errorf("%q -> %q: got %q", c[0], c[1], got)
		}
	}
}
