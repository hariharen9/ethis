// Package session serves the editor for one document until its window is closed.
package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hariharen9/ethis/internal/source"
)

const maxBody = 64 << 20

// Result is how a session ended.
type Result struct {
	Before, After string
	// Unsaved is true when edits were discarded or left unsaved.
	Unsaved bool
	// Recovery is where unsaved text was kept, if the window closed without saving.
	Recovery string
	// Lost is the unsaved text itself, when it could not be written anywhere.
	Lost string
}

type image struct {
	path   string
	newDir string
}

// Session is one document open in one window.
type Session struct {
	src   source.Source
	ui    fs.FS
	ln    net.Listener
	token string

	previewLn    net.Listener
	previewToken string
	previewRoot  string
	previewRel   string
	previewFile  string

	byeGrace, dropGrace, poll time.Duration
	keepIn                    []string // folders to try for unsaved text
	info                      source.Info

	mu          sync.Mutex
	saveMu      sync.Mutex
	before      []byte   // text the final diff is measured from
	now         []byte   // text last read or written
	draft       []byte   // unsaved text, or nil
	base        []byte   // the version draft was edited from
	prior       []byte   // the draft before this one
	previewText []byte   // latest HTML sent by the page for the live preview
	seq         int64    // number of the newest draft or save seen
	seen        [][]byte // versions the page may refer to by hash
	images      []image
	pages       map[chan string]bool
	ending      *time.Timer
	end         chan bool // true to discard
	once        sync.Once
}

// New reads the document and claims a local port.
func New(src source.Source, ui fs.FS) (*Session, error) {
	text, err := src.Load()
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	b := make([]byte, 24)
	rand.Read(b)
	home, _ := os.UserHomeDir()
	s := &Session{
		src: src, info: src.Info(), ui: ui, ln: ln, token: hex.EncodeToString(b), before: text, now: text, previewText: text, seen: [][]byte{text}, keepIn: []string{os.TempDir(), home},
		byeGrace: 1500 * time.Millisecond, dropGrace: 30 * time.Second, poll: 600 * time.Millisecond,
		pages: map[chan string]bool{}, end: make(chan bool, 1),
	}
	if f, ok := src.(*source.File); ok {
		pln, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			ln.Close()
			return nil, err
		}
		root, rel, real, err := previewPaths(f.Path)
		if err != nil {
			pln.Close()
			ln.Close()
			return nil, err
		}
		pb := make([]byte, 24)
		rand.Read(pb)
		s.previewLn, s.previewToken = pln, hex.EncodeToString(pb)
		s.previewRoot, s.previewRel, s.previewFile = root, rel, real
		escaped := (&url.URL{Path: "/" + rel}).EscapedPath()
		s.info.Preview = fmt.Sprintf("http://%s/p/%s%s", pln.Addr(), s.previewToken, escaped)
	}
	return s, nil
}

// previewPaths finds the project root and the document's path inside it, for the preview server.
func previewPaths(file string) (root, rel, real string, err error) {
	dir := filepath.Dir(file)
	root, err = filepath.EvalSymlinks(project(dir))
	if err != nil {
		return "", "", "", err
	}
	dirReal, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", "", "", err
	}
	real = filepath.Join(dirReal, filepath.Base(file))
	if r, err := filepath.EvalSymlinks(file); err == nil {
		real = r
	}
	rel, err = filepath.Rel(root, real)
	if err != nil || !filepath.IsLocal(rel) {
		root = dirReal
		rel = filepath.Base(file)
		real = filepath.Join(dirReal, filepath.Base(file))
	}
	return root, filepath.ToSlash(rel), real, nil
}

// Configure applies per-invocation editor flags (read-only, raw mode, initial line/col).
func (s *Session) Configure(readOnly, forceRaw bool, line, col int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if readOnly {
		s.info.ReadOnly = true
		s.info.CanImages = false
	}
	if forceRaw {
		s.info.Raw = true
		s.info.ForceRaw = true
	}
	if line > 0 {
		s.info.Line = line
		s.info.Col = col
	}
}

// URL is the private address of the editor.
func (s *Session) URL() string { return fmt.Sprintf("http://%s/s/%s/", s.ln.Addr(), s.token) }

func hash(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:12])
}

// Run serves until the editor closes or ctx is cancelled.
func (s *Session) Run(ctx context.Context) Result {
	srv := &http.Server{Handler: s.guard(s.routes()), ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(s.ln)
	var psrv *http.Server
	if s.previewLn != nil {
		psrv = &http.Server{Handler: s.previewHandler(), ReadHeaderTimeout: 10 * time.Second}
		go psrv.Serve(s.previewLn)
	}
	watching, stop := context.WithCancel(ctx)
	defer stop()
	if f, ok := s.src.(*source.File); ok {
		go s.watch(watching, f)
	}
	discard := false
	select {
	case discard = <-s.end:
	case <-ctx.Done():
	}
	// Let the reply to the closing request go out first.
	quit, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if srv.Shutdown(quit) != nil {
		srv.Close()
	}
	if psrv != nil {
		quit2, cancel2 := context.WithTimeout(context.Background(), 300*time.Millisecond)
		if psrv.Shutdown(quit2) != nil {
			psrv.Close()
		}
		cancel2()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	r := Result{Before: string(s.before), After: string(s.now)}
	if discard {
		r.Unsaved = true
	} else if s.draft != nil && string(s.draft) != string(s.now) {
		r.Unsaved = true
		if r.Recovery = s.keep(s.draft); r.Recovery == "" {
			r.Lost = string(s.draft)
		}
		return r
	}
	s.tidy(string(s.now))
	return r
}

func (s *Session) finish(discard bool) { s.once.Do(func() { s.end <- discard }) }

/* ---------- requests ---------- */

func (s *Session) guard(next http.Handler) http.Handler {
	addr := s.ln.Addr().String()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		// A foreign Host means another site is pointing its own name at this machine.
		if r.Host != addr {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		if o := r.Header.Get("Origin"); o != "" && o != "http://"+addr {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		rest, ok := strings.CutPrefix(r.URL.Path, "/s/")
		token, tail, slash := strings.Cut(rest, "/")
		if !ok || !slash || subtle.ConstantTimeCompare([]byte(token), []byte(s.token)) != 1 {
			http.NotFound(w, r)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL = &url.URL{Path: "/" + tail, RawQuery: r.URL.RawQuery}
		next.ServeHTTP(w, r2)
	})
}

func (s *Session) routes() http.Handler {
	m := http.NewServeMux()
	files := http.FileServerFS(s.ui)
	m.HandleFunc("GET /{$}", s.index)
	m.Handle("GET /", files)
	m.HandleFunc("GET /api/session", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		info := s.info
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(info)
	})
	m.HandleFunc("GET /api/doc", s.load)
	m.HandleFunc("PUT /api/doc", s.save)
	m.HandleFunc("GET /api/draft", s.restore)
	m.HandleFunc("PUT /api/draft", s.keepDraft)
	m.HandleFunc("PATCH /api/draft", s.keepDraft)
	m.HandleFunc("DELETE /api/draft", s.keepDraft)
	m.HandleFunc("POST /api/close", func(w http.ResponseWriter, r *http.Request) {
		s.finish(r.URL.Query().Get("discard") == "true")
	})
	m.HandleFunc("POST /api/bye", func(w http.ResponseWriter, r *http.Request) { s.endSoon(s.byeGrace) })
	m.HandleFunc("GET /api/events", s.events)
	m.HandleFunc("PUT /api/preview", s.keepPreview)
	m.HandleFunc("GET /asset", s.asset)
	m.HandleFunc("POST /api/image", s.image)
	return m
}

func (s *Session) index(w http.ResponseWriter, r *http.Request) {
	page, err := fs.ReadFile(s.ui, "index.html")
	if err != nil {
		http.Error(w, "The editor was not built into this program. Run the UI build first.", http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	frames := "'self'"
	if s.previewLn != nil {
		frames += " http://" + s.previewLn.Addr().String()
	}
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src * data: blob:; connect-src 'self'; frame-src "+frames+"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	io.WriteString(w, strings.Replace(string(page), `name="ethis" content="web"`, `name="ethis" content="terminal"`, 1))
}

func body(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		http.Error(w, "This is too large to save.", http.StatusRequestEntityTooLarge)
		return nil, false
	}
	return b, true
}

/* ---------- unsaved text ---------- */

func number(v string) int64 {
	n, _ := strconv.ParseInt(v, 10, 64)
	return n
}

// remember keeps a version the page may later say it edited. Call it with mu held.
func (s *Session) remember(text []byte) {
	s.seen = append(s.seen, text)
	if len(s.seen) > 6 {
		s.seen = s.seen[1:]
	}
}

func (s *Session) version(h string) []byte {
	for _, t := range append([][]byte{s.draft, s.prior, s.now}, s.seen...) {
		if t != nil && hash(t) == h {
			return t
		}
	}
	return nil
}

// keepDraft stores, changes or drops the unsaved text. Requests are numbered by the
// page, because they can arrive late: after a newer one, or after a save.
func (s *Session) keepDraft(w http.ResponseWriter, r *http.Request) {
	text, ok := body(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	s.mu.Lock()
	defer s.mu.Unlock()
	if n := number(q.Get("n")); n > 0 && n <= s.seq {
		http.Error(w, "out of date", http.StatusConflict)
		return
	}
	switch r.Method {
	case http.MethodDelete:
		text = nil
	case http.MethodPatch:
		of, from, to := s.version(q.Get("of")), number(q.Get("from")), number(q.Get("to"))
		if of == nil || from < 0 || to < from || to > int64(len(of)) {
			http.Error(w, "unknown version", http.StatusConflict)
			return
		}
		text = slices.Concat(of[:from], text, of[to:])
	}
	s.seq = max(s.seq, number(q.Get("n")))
	s.prior, s.draft = s.draft, text
	if text == nil {
		return
	}
	if s.base = s.version(r.Header.Get("X-Base")); s.base == nil {
		s.base = s.now
	}
	w.Header().Set("X-Hash", hash(text))
}

// restore gives a reloaded page its unsaved text back.
func (s *Session) restore(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.draft == nil || string(s.draft) == string(s.now) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"text": string(s.draft), "base": string(s.base)})
}

// keepPreview stores the page's current text for the live HTML preview.
func (s *Session) keepPreview(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.src.(*source.File); !ok {
		http.NotFound(w, r)
		return
	}
	text, ok := body(w, r)
	if !ok {
		return
	}
	s.mu.Lock()
	s.previewText = text
	s.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

func (s *Session) load(w http.ResponseWriter, r *http.Request) {
	s.saveMu.Lock()
	defer s.saveMu.Unlock()
	text, err := s.src.Load()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.mu.Lock()
	if string(text) != string(s.now) {
		// Someone else's edit: the final diff should show only this session's work.
		s.before, s.now = text, text
		s.remember(text)
	}
	s.mu.Unlock()
	reply(w, http.StatusOK, text)
}

func reply(w http.ResponseWriter, status int, text []byte) {
	h := w.Header()
	h.Set("Content-Type", "text/plain; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Hash", hash(text))
	w.WriteHeader(status)
	w.Write(text)
}

func (s *Session) save(w http.ResponseWriter, r *http.Request) {
	match := r.Header.Get("If-Match")
	if match == "" {
		http.Error(w, "Saving needs to know which version was edited.", http.StatusBadRequest)
		return
	}
	text, ok := body(w, r)
	if !ok {
		return
	}
	s.saveMu.Lock()
	defer s.saveMu.Unlock()
	current, err := s.src.Load()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if hash(current) != match {
		s.mu.Lock()
		s.before, s.now = current, current
		s.remember(current)
		s.mu.Unlock()
		reply(w, http.StatusConflict, current)
		return
	}
	stored, err := s.src.Save(text)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.mu.Lock()
	s.now = stored
	s.remember(stored)
	// Edits typed while a slow save was running are newer than it, and stay.
	if n := number(r.Header.Get("X-Seq")); n == 0 || n > s.seq {
		s.seq, s.draft, s.prior = max(s.seq, n), nil, nil
	}
	s.mu.Unlock()
	reply(w, http.StatusOK, stored)
}

/* ---------- open windows ---------- */

func (s *Session) events(w http.ResponseWriter, r *http.Request) {
	flush, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming is not supported", http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	ch := make(chan string, 4)
	s.mu.Lock()
	s.pages[ch] = true
	if s.ending != nil {
		s.ending.Stop()
		s.ending = nil
	}
	s.mu.Unlock()
	fmt.Fprint(w, ": hello\n\n")
	flush.Flush()
	defer func() {
		s.mu.Lock()
		delete(s.pages, ch)
		waiting := s.ending != nil
		s.mu.Unlock()
		if !waiting {
			s.endSoon(s.dropGrace)
		}
	}()
	beat := time.NewTicker(15 * time.Second)
	defer beat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case v := <-ch:
			fmt.Fprintf(w, "event: disk\ndata: %s\n\n", v)
		case <-beat.C:
			fmt.Fprint(w, ": beat\n\n")
		}
		flush.Flush()
	}
}

// endSoon ends the session unless a window connects again, as it does after a reload.
func (s *Session) endSoon(after time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ending != nil {
		s.ending.Stop()
	}
	s.ending = time.AfterFunc(after, func() {
		s.mu.Lock()
		open := len(s.pages)
		s.ending = nil
		s.mu.Unlock()
		if open == 0 {
			s.finish(false)
		}
	})
}

func (s *Session) watch(ctx context.Context, f *source.File) {
	var size int64
	var mod time.Time
	stat := func() bool {
		st, err := os.Stat(f.Path)
		if err != nil || (st.Size() == size && st.ModTime().Equal(mod)) {
			return false
		}
		size, mod = st.Size(), st.ModTime()
		return true
	}
	stat()
	told := ""
	tick := time.NewTicker(s.poll)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		if !stat() {
			continue
		}
		s.saveMu.Lock()
		text, err := f.Load()
		s.saveMu.Unlock()
		if err != nil {
			continue
		}
		h := hash(text)
		s.mu.Lock()
		if h != hash(s.now) && h != told {
			for ch := range s.pages {
				select {
				case ch <- h:
				default:
				}
			}
		}
		told = h
		s.mu.Unlock()
	}
}

/* ---------- live preview ---------- */

// The preview server is a separate loopback origin: scripts in the page can load
// their own CSS, JS and assets, but cannot reach the editor or its session token.
var previewTypes = map[string]string{
	".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js":  "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8",
	".xml":  "application/xml; charset=utf-8",
	".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".eot": "application/vnd.ms-fontobject",
	".wasm": "application/wasm",
	".mp3":  "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
	".mp4": "video/mp4", ".webm": "video/webm",
}

func previewType(ext string) string {
	if t, ok := previewTypes[ext]; ok {
		return t
	}
	return types[ext]
}

func hiddenPath(p string) bool {
	for _, seg := range strings.Split(filepath.ToSlash(p), "/") {
		if seg == "" || strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return false
}

func (s *Session) previewCSP() string {
	frame := "'self' http://" + s.ln.Addr().String()
	return "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https: http:; style-src 'self' 'unsafe-inline' data: https: http:; img-src * data: blob:; font-src * data:; media-src * data: blob:; connect-src *; frame-src * data: blob:; worker-src * blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors " + frame
}

func (s *Session) previewDoc(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", s.previewCSP())
	if r.Method == http.MethodHead {
		return
	}
	s.mu.Lock()
	b := s.previewText
	s.mu.Unlock()
	w.Write(b)
}

func (s *Session) previewHandler() http.Handler {
	addr := s.previewLn.Addr().String()
	prefix := "/p/" + s.previewToken + "/"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cache-Control", "no-store")
		if r.Host != addr {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		raw := r.URL.Path
		rel, ok := strings.CutPrefix(raw, prefix)
		if !ok {
			// A page on this origin may use root-relative URLs such as /style.css.
			if r.Header.Get("Sec-Fetch-Site") != "same-origin" {
				http.NotFound(w, r)
				return
			}
			rel = strings.TrimPrefix(raw, "/")
		}
		if strings.ContainsAny(rel, "\\\x00") {
			http.NotFound(w, r)
			return
		}
		rel = strings.TrimPrefix(path.Clean("/"+rel), "/")
		if rel == "" {
			http.NotFound(w, r)
			return
		}
		if rel == s.previewRel {
			s.previewDoc(w, r)
			return
		}
		if hiddenPath(rel) {
			http.NotFound(w, r)
			return
		}
		full := filepath.Join(s.previewRoot, filepath.FromSlash(rel))
		real, err := filepath.EvalSymlinks(full)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		inside, err := filepath.Rel(s.previewRoot, real)
		if err != nil || !filepath.IsLocal(inside) || hiddenPath(inside) {
			http.NotFound(w, r)
			return
		}
		if real == s.previewFile {
			s.previewDoc(w, r)
			return
		}
		kind := previewType(strings.ToLower(path.Ext(inside)))
		if kind == "" {
			http.NotFound(w, r)
			return
		}
		b, err := os.ReadFile(real)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		h.Set("Content-Type", kind)
		if strings.HasPrefix(kind, "text/html") {
			h.Set("Content-Security-Policy", s.previewCSP())
		}
		if r.Method == http.MethodHead {
			return
		}
		w.Write(b)
	})
}

/* ---------- images ---------- */

var types = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".svg": "image/svg+xml", ".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon",
}

// project is the folder images may be read from: the repository, or else the file's own folder.
func project(dir string) string {
	for d := dir; ; d = filepath.Dir(d) {
		if _, err := os.Stat(filepath.Join(d, ".git")); err == nil {
			return d
		}
		if filepath.Dir(d) == d {
			return dir
		}
	}
}

func (s *Session) asset(w http.ResponseWriter, r *http.Request) {
	f, ok := s.src.(*source.File)
	want := r.URL.Query().Get("path")
	if decoded, err := url.PathUnescape(want); err == nil {
		want = decoded
	}
	kind := types[strings.ToLower(path.Ext(want))]
	if !ok || kind == "" {
		http.NotFound(w, r)
		return
	}
	dir := filepath.Dir(f.Path)
	root, err := filepath.EvalSymlinks(project(dir))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	full := filepath.Join(dir, filepath.FromSlash(want))
	if strings.HasPrefix(want, "/") {
		full = filepath.Join(root, filepath.FromSlash(want))
	}
	real, err := filepath.EvalSymlinks(full)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	rel, err := filepath.Rel(root, real)
	if err != nil || !filepath.IsLocal(rel) || types[strings.ToLower(filepath.Ext(real))] == "" {
		http.NotFound(w, r)
		return
	}
	b, err := os.ReadFile(real)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", kind)
	h.Set("Cache-Control", "no-cache")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	w.Write(b)
}

func (s *Session) image(w http.ResponseWriter, r *http.Request) {
	f, ok := s.src.(*source.File)
	if !ok {
		http.Error(w, "GitHub does not accept pasted images from here. Add the image on GitHub, then paste its address.", http.StatusBadRequest)
		return
	}
	ext := ""
	for e, t := range types {
		if t == strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]) && e != ".jpeg" {
			ext = e
		}
	}
	if ext == "" {
		http.Error(w, "That kind of image can’t be added. Try a PNG or JPEG.", http.StatusUnsupportedMediaType)
		return
	}
	b, ok := body(w, r)
	if !ok {
		return
	}
	dir := filepath.Dir(f.Path)
	folder, made := "images", ""
	for _, name := range []string{"images", "assets", "img"} {
		if st, err := os.Stat(filepath.Join(dir, name)); err == nil && st.IsDir() {
			folder = name
			break
		}
	}
	if _, err := os.Stat(filepath.Join(dir, folder)); errors.Is(err, fs.ErrNotExist) {
		made = filepath.Join(dir, folder)
		if err := os.Mkdir(made, 0o755); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
	}
	stem := strings.ToLower(strings.TrimSuffix(filepath.Base(f.Path), filepath.Ext(f.Path)))
	stem = strings.Map(func(c rune) rune {
		if strings.ContainsRune(" ()[]<>#?%", c) {
			return '-'
		}
		return c
	}, stem) + "-" + time.Now().Format("20060102-150405")
	for i := 1; ; i++ {
		name := stem + ext
		if i > 1 {
			name = fmt.Sprintf("%s-%d%s", stem, i, ext)
		}
		full := filepath.Join(dir, folder, name)
		out, err := os.OpenFile(full, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if errors.Is(err, fs.ErrExist) {
			continue
		}
		if err == nil {
			_, err = out.Write(b)
			if cerr := out.Close(); err == nil {
				err = cerr
			}
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.mu.Lock()
		s.images = append(s.images, image{full, made})
		s.mu.Unlock()
		io.WriteString(w, folder+"/"+name)
		return
	}
}

// tidy removes images this session added that the saved text does not use.
func (s *Session) tidy(text string) {
	for _, im := range s.images {
		if !strings.Contains(text, filepath.Base(im.path)) {
			os.Remove(im.path)
		}
	}
	for _, im := range s.images {
		if im.newDir != "" {
			os.Remove(im.newDir) // only succeeds when empty
		}
	}
}

// keep writes unsaved text somewhere safe and returns the path, or "" when nowhere works.
func (s *Session) keep(text []byte) string {
	name := s.src.Info().Kind + ".md"
	if f, ok := s.src.(*source.File); ok {
		name = strings.ReplaceAll(filepath.Base(f.Path), "*", "_")
	}
	for _, dir := range s.keepIn {
		out, err := os.CreateTemp(dir, "ethis-unsaved-*-"+name)
		if err != nil {
			continue
		}
		_, err = out.Write(text)
		if cerr := out.Close(); err == nil && cerr == nil {
			return out.Name()
		}
		os.Remove(out.Name())
	}
	return ""
}
