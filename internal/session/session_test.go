package session

import (
	"bufio"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/hariharen9/ethis/internal/source"
)

type fixture struct {
	*testing.T
	s    *Session
	path string
	done chan Result
}

func start(t *testing.T, text string) *fixture {
	t.Helper()
	p := filepath.Join(t.TempDir(), "a.md")
	os.WriteFile(p, []byte(text), 0o644)
	src, err := source.OpenFile(p)
	if err != nil {
		t.Fatal(err)
	}
	ui := fstest.MapFS{"index.html": {Data: []byte(`<meta name="ethis" content="web" />`)}, "x.js": {Data: []byte("1")}}
	s, err := New(src, ui)
	if err != nil {
		t.Fatal(err)
	}
	s.byeGrace, s.dropGrace, s.poll = 150*time.Millisecond, 400*time.Millisecond, 30*time.Millisecond
	f := &fixture{t, s, p, make(chan Result, 1)}
	go func() { f.done <- s.Run(t.Context()) }()
	return f
}

func (f *fixture) call(method, path, body string, h map[string]string) (*http.Response, string) {
	f.Helper()
	req, _ := http.NewRequest(method, f.s.URL()+path, strings.NewReader(body))
	for k, v := range h {
		if k == "Host" {
			req.Host = v
		} else {
			req.Header.Set(k, v)
		}
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		f.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	return r, string(b)
}

func (f *fixture) result() Result {
	f.Helper()
	select {
	case r := <-f.done:
		return r
	case <-time.After(5 * time.Second):
		f.Fatal("the session did not end")
		return Result{}
	}
}

func (f *fixture) events() (chan string, func()) {
	r, err := http.Get(f.s.URL() + "api/events")
	if err != nil {
		f.Fatal(err)
	}
	ch := make(chan string, 10)
	go func() {
		sc := bufio.NewScanner(r.Body)
		for sc.Scan() {
			if strings.HasPrefix(sc.Text(), "event:") {
				ch <- strings.TrimSpace(strings.TrimPrefix(sc.Text(), "event:"))
			}
		}
	}()
	return ch, func() { r.Body.Close() }
}

func TestSaveThenClose(t *testing.T) {
	f := start(t, "a\r\nb")
	r, body := f.call("GET", "api/doc", "", nil)
	if body != "a\r\nb" {
		t.Fatalf("got %q", body)
	}
	r, _ = f.call("PUT", "api/doc", "a\r\nB", map[string]string{"If-Match": r.Header.Get("X-Hash")})
	if r.StatusCode != 200 {
		t.Fatal(r.Status)
	}
	f.call("POST", "api/close?discard=false", "", nil)
	got := f.result()
	if got.Before != "a\r\nb" || got.After != "a\r\nB" || got.Unsaved || got.Recovery != "" {
		t.Fatalf("%+v", got)
	}
}

func TestNeverOverwritesAChangeMadeElsewhere(t *testing.T) {
	f := start(t, "a")
	r, _ := f.call("GET", "api/doc", "", nil)
	os.WriteFile(f.path, []byte("theirs"), 0o644)
	r2, body := f.call("PUT", "api/doc", "mine", map[string]string{"If-Match": r.Header.Get("X-Hash")})
	if r2.StatusCode != 409 || body != "theirs" {
		t.Fatal(r2.Status, body)
	}
	if b, _ := os.ReadFile(f.path); string(b) != "theirs" {
		t.Fatalf("overwritten: %q", b)
	}
	if r3, _ := f.call("PUT", "api/doc", "mine", map[string]string{"If-Match": r2.Header.Get("X-Hash")}); r3.StatusCode != 200 {
		t.Fatal("after choosing, saving should work: ", r3.Status)
	}
	if r4, _ := f.call("PUT", "api/doc", "x", nil); r4.StatusCode != 400 {
		t.Fatal("saving blind should be refused: ", r4.Status)
	}
}

func TestTellsThePageWhenTheFileChanges(t *testing.T) {
	f := start(t, "a")
	f.call("GET", "api/doc", "", nil)
	ev, stop := f.events()
	defer stop()
	time.Sleep(60 * time.Millisecond)
	os.WriteFile(f.path, []byte("changed"), 0o644)
	select {
	case e := <-ev:
		if e != "disk" {
			t.Fatal(e)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no event")
	}
}

func TestClosingTheWindowKeepsUnsavedText(t *testing.T) {
	f := start(t, "a")
	f.call("GET", "api/doc", "", nil)
	_, stop := f.events()
	f.call("PUT", "api/draft", "unsaved", nil)
	stop()
	f.call("POST", "api/bye", "", nil)
	r := f.result()
	defer os.Remove(r.Recovery)
	if !r.Unsaved || r.Recovery == "" {
		t.Fatalf("%+v", r)
	}
	if b, _ := os.ReadFile(r.Recovery); string(b) != "unsaved" {
		t.Fatalf("got %q", b)
	}
	if b, _ := os.ReadFile(f.path); string(b) != "a" {
		t.Fatalf("file changed: %q", b)
	}
}

func TestReloadingThePageDoesNotEndTheSession(t *testing.T) {
	f := start(t, "a")
	_, stop := f.events()
	stop()
	f.call("POST", "api/bye", "", nil)
	time.Sleep(40 * time.Millisecond)
	_, stop = f.events()
	select {
	case r := <-f.done:
		t.Fatalf("ended: %+v", r)
	case <-time.After(700 * time.Millisecond):
	}
	stop()
	if r := f.result(); r.Unsaved {
		t.Fatalf("%+v", r)
	}
}

func TestDiscard(t *testing.T) {
	f := start(t, "a")
	f.call("PUT", "api/draft", "unsaved", nil)
	f.call("POST", "api/close?discard=true", "", nil)
	if r := f.result(); !r.Unsaved || r.Recovery != "" {
		t.Fatalf("%+v", r)
	}
}

func TestOtherSitesCannotReachTheFile(t *testing.T) {
	f := start(t, "secret")
	base := f.s.URL()
	host := strings.SplitN(strings.TrimPrefix(base, "http://"), "/", 2)[0]
	if !strings.HasPrefix(host, "127.0.0.1:") {
		t.Fatal(host)
	}
	if r, err := http.Get("http://" + host + "/s/wrong/api/doc"); err != nil || r.StatusCode != 404 {
		t.Fatal("a wrong token should be refused", err)
	}
	if r, _ := f.call("GET", "api/doc", "", map[string]string{"Host": "evil.example"}); r.StatusCode != 403 {
		t.Fatal("a foreign Host should be refused: ", r.Status)
	}
	if r, _ := f.call("POST", "api/close?discard=true", "", map[string]string{"Origin": "https://evil.example"}); r.StatusCode != 403 {
		t.Fatal("a foreign Origin should be refused: ", r.Status)
	}
	r, body := f.call("GET", "", "", nil)
	if !strings.Contains(body, `content="terminal"`) || !strings.Contains(r.Header.Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Fatal(body, r.Header)
	}
}

func TestOnlyImagesInsideTheProjectAreServed(t *testing.T) {
	f := start(t, "a")
	dir := filepath.Dir(f.path)
	os.WriteFile(filepath.Join(dir, "ok.png"), []byte("png"), 0o644)
	os.WriteFile(filepath.Join(dir, "secret.txt"), []byte("no"), 0o644)
	outside := filepath.Join(filepath.Dir(dir), "outside.png")
	os.WriteFile(outside, []byte("no"), 0o644)
	for path, want := range map[string]int{"ok.png": 200, "./ok.png": 200, "/ok.png": 200, "secret.txt": 404, "../outside.png": 404, "none.png": 404} {
		if r, _ := f.call("GET", "asset?path="+path, "", nil); r.StatusCode != want {
			t.Errorf("%s: %s", path, r.Status)
		}
	}
}

func TestPreviewRunsOnItsOwnOriginAndServesWebFilesOnly(t *testing.T) {
	f := start(t, "<h1>old</h1>")
	dir := filepath.Dir(f.path)
	os.WriteFile(filepath.Join(dir, "style.css"), []byte("h1{color:red}"), 0o644)
	os.WriteFile(filepath.Join(dir, "app.js"), []byte("window.ran=true"), 0o644)
	os.WriteFile(filepath.Join(dir, "secret.txt"), []byte("no"), 0o644)
	os.WriteFile(filepath.Join(dir, ".hidden.css"), []byte("no"), 0o644)
	outside := filepath.Join(filepath.Dir(dir), "outside.css")
	os.WriteFile(outside, []byte("no"), 0o644)

	prev := f.s.info.Preview
	if prev == "" {
		t.Fatal("no preview URL")
	}
	pu, err := url.Parse(prev)
	if err != nil {
		t.Fatal(err)
	}
	main, _ := url.Parse(f.s.URL())
	if pu.Host == main.Host {
		t.Fatal("preview must not share the editor origin")
	}
	r, body := f.call("GET", "", "", nil)
	if !strings.Contains(r.Header.Get("Content-Security-Policy"), "frame-src 'self' http://"+pu.Host) {
		t.Fatal("editor CSP must allow the preview origin")
	}
	_ = body

	req, _ := http.NewRequest("PUT", f.s.URL()+"api/preview", strings.NewReader("<h1>new</h1><script>window.parent.x=1</script>"))
	r, err = http.DefaultClient.Do(req)
	if err != nil || r.StatusCode != 204 {
		t.Fatal("preview text was not accepted", err, r.StatusCode)
	}
	r, _ = http.Get(prev)
	bodyb, _ := io.ReadAll(r.Body)
	if r.StatusCode != 200 || string(bodyb) != "<h1>new</h1><script>window.parent.x=1</script>" {
		t.Fatal(r.Status, string(bodyb))
	}
	if csp := r.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "script-src") || !strings.Contains(csp, "frame-ancestors 'self' http://"+main.Host) {
		t.Fatal(csp)
	}

	base := prev[:strings.LastIndex(prev, "/")+1]
	for path, want := range map[string]int{"style.css": 200, "app.js": 200, "secret.txt": 404, ".hidden.css": 404, "../outside.css": 404} {
		r, _ := http.Get(base + path)
		if r.StatusCode != want {
			t.Errorf("%s: %s", path, r.Status)
		}
	}
	root := "http://" + pu.Host + "/style.css"
	r, _ = http.Get(root)
	if r.StatusCode != 404 {
		t.Fatal("a root-relative file needs same-origin fetch metadata: ", r.Status)
	}
	req, _ = http.NewRequest("GET", root, nil)
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	r, _ = http.DefaultClient.Do(req)
	if r.StatusCode != 200 || r.Header.Get("Content-Type") != "text/css; charset=utf-8" {
		t.Fatal(r.Status, r.Header)
	}

	req, _ = http.NewRequest("GET", prev, nil)
	req.Host = "evil.example"
	r, _ = http.DefaultClient.Do(req)
	if r.StatusCode != 403 {
		t.Fatal("a foreign Host should be refused by the preview: ", r.Status)
	}
	if r, _ := f.call("GET", "api/doc", "", map[string]string{"Origin": "http://" + pu.Host}); r.StatusCode != 403 {
		t.Fatal("the preview origin must not reach the editor API: ", r.Status)
	}
}

func TestPastedImagesAreSavedAndTidied(t *testing.T) {
	f := start(t, "a")
	png := map[string]string{"Content-Type": "image/png"}
	_, used := f.call("POST", "api/image", "one", png)
	_, unused := f.call("POST", "api/image", "two", png)
	if !strings.HasPrefix(used, "images/a-") || used == unused {
		t.Fatal(used, unused)
	}
	r, _ := f.call("GET", "api/doc", "", nil)
	f.call("PUT", "api/doc", "![]("+used+")", map[string]string{"If-Match": r.Header.Get("X-Hash")})
	f.call("POST", "api/close?discard=false", "", nil)
	f.result()
	dir := filepath.Dir(f.path)
	if _, err := os.Stat(filepath.Join(dir, used)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, unused)); err == nil {
		t.Fatal("the unused image was left behind")
	}
	if r, _ := http.Post(f.s.URL()+"api/image", "text/html", strings.NewReader("x")); r != nil && r.StatusCode == 200 {
		t.Fatal("only images may be saved")
	}
}

func TestClosingNeverDropsADraft(t *testing.T) {
	f := start(t, "a")
	f.call("PUT", "api/draft", "newer", nil)
	f.call("POST", "api/close?discard=false", "", nil)
	r := f.result()
	defer os.Remove(r.Recovery)
	if b, _ := os.ReadFile(r.Recovery); !r.Unsaved || string(b) != "newer" {
		t.Fatalf("%+v %q", r, b)
	}
}

func (f *fixture) hash() string {
	r, _ := f.call("GET", "api/doc", "", nil)
	return r.Header.Get("X-Hash")
}

func TestASaveKeepsEditsTypedAfterItStarted(t *testing.T) {
	f := start(t, "a")
	h := f.hash()
	f.call("PUT", "api/draft?n=5", "newer", map[string]string{"X-Base": h})
	f.call("PUT", "api/doc", "saved", map[string]string{"If-Match": h, "X-Seq": "3"})
	f.call("PUT", "api/draft?n=4", "late and old", nil)
	f.call("POST", "api/close?discard=false", "", nil)
	r := f.result()
	defer os.Remove(r.Recovery)
	if b, _ := os.ReadFile(r.Recovery); string(b) != "newer" || r.After != "saved" {
		t.Fatalf("%+v %q", r, b)
	}
}

func TestASaveClearsOlderDrafts(t *testing.T) {
	f := start(t, "a")
	h := f.hash()
	f.call("PUT", "api/draft?n=5", "older", nil)
	f.call("PUT", "api/doc", "saved", map[string]string{"If-Match": h, "X-Seq": "6"})
	f.call("PUT", "api/draft?n=5", "older, arriving late", nil)
	f.call("POST", "api/close?discard=false", "", nil)
	if r := f.result(); r.Unsaved {
		t.Fatalf("%+v", r)
	}
}

func TestTheLastEditsArriveAsASmallChange(t *testing.T) {
	f := start(t, "héllo")
	h := f.hash()
	f.call("PUT", "api/draft?n=1", "héllo wörld", map[string]string{"X-Base": h})
	// Measured from the draft before, in case the one after it never arrived.
	r, _ := f.call("PATCH", "api/draft?n=2&from=6&to=6&of="+hash([]byte("héllo")), "!", nil)
	if r.StatusCode != 200 {
		t.Fatal(r.Status)
	}
	if r, _ := f.call("PATCH", "api/draft?n=3&from=0&to=1&of=nonsense", "!", nil); r.StatusCode != 409 {
		t.Fatal("a change to an unknown text must be refused: ", r.Status)
	}
	if r, _ := f.call("PATCH", "api/draft?n=4&from=5&to=99&of="+hash([]byte("héllo")), "!", nil); r.StatusCode != 409 {
		t.Fatal("a change out of range must be refused: ", r.Status)
	}
	_, body := f.call("GET", "api/draft", "", nil)
	if !strings.Contains(body, `"text":"héllo!"`) || !strings.Contains(body, `"base":"héllo"`) {
		t.Fatal(body)
	}
}

func TestNoDraftToRestore(t *testing.T) {
	f := start(t, "a")
	if r, _ := f.call("GET", "api/draft", "", nil); r.StatusCode != 204 {
		t.Fatal(r.Status)
	}
}

func TestTextIsHandedBackWhenItCannotBeKept(t *testing.T) {
	f := start(t, "a")
	f.s.keepIn = []string{filepath.Join(t.TempDir(), "missing")}
	_, name := f.call("POST", "api/image", "one", map[string]string{"Content-Type": "image/png"})
	f.call("PUT", "api/draft?n=1", "![]("+name+")", nil)
	f.call("POST", "api/close?discard=false", "", nil)
	r := f.result()
	if !r.Unsaved || r.Recovery != "" || r.Lost != "![]("+name+")" {
		t.Fatalf("%+v", r)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(f.path), name)); err != nil {
		t.Fatal("its image was removed")
	}
}
