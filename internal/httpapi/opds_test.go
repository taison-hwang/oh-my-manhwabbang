package httpapi

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"shelf/internal/auth"
	"shelf/internal/ids"
	"shelf/internal/index"
	"shelf/internal/natsort"
	"shelf/internal/openpool"
	"shelf/internal/thumbs"
)

const opdsCatalogURL = "/opds/v1.2/catalog"

// parsedFeed reads a feed back with the standard parser, so a test never
// trusts the writer to judge its own output.
type parsedFeed struct {
	XMLName xml.Name      `xml:"http://www.w3.org/2005/Atom feed"`
	ID      string        `xml:"http://www.w3.org/2005/Atom id"`
	Title   string        `xml:"http://www.w3.org/2005/Atom title"`
	Updated string        `xml:"http://www.w3.org/2005/Atom updated"`
	Links   []parsedLink  `xml:"http://www.w3.org/2005/Atom link"`
	Entries []parsedEntry `xml:"http://www.w3.org/2005/Atom entry"`
}
type parsedEntry struct {
	ID      string       `xml:"http://www.w3.org/2005/Atom id"`
	Title   string       `xml:"http://www.w3.org/2005/Atom title"`
	Content *string      `xml:"http://www.w3.org/2005/Atom content"`
	Links   []parsedLink `xml:"http://www.w3.org/2005/Atom link"`
}
type parsedLink struct {
	Rel   string `xml:"rel,attr"`
	Type  string `xml:"type,attr"`
	Href  string `xml:"href,attr"`
	Count int    `xml:"http://vaemendis.net/opds-pse/ns count,attr"`
}

func linkHref(links []parsedLink, rel string) string {
	for _, l := range links {
		if l.Rel == rel {
			return l.Href
		}
	}
	return ""
}

func (f parsedFeed) titles() []string {
	out := make([]string, 0, len(f.Entries))
	for _, e := range f.Entries {
		out = append(out, e.Title)
	}
	return out
}

func parseFeed(t *testing.T, body []byte) parsedFeed {
	t.Helper()
	var f parsedFeed
	if err := xml.Unmarshal(body, &f); err != nil {
		t.Fatalf("the feed is not well-formed XML: %v\n%s", err, body)
	}
	for _, e := range f.Entries {
		// RFC 4287 §4.1.2. SHELF has no page to offer as rel="alternate".
		if e.Content == nil {
			t.Errorf("entry %q has no atom:content", e.Title)
		}
	}
	return f
}

func getFeed(t *testing.T, e *env, target string) parsedFeed {
	t.Helper()
	w := e.get(target)
	if w.Code != http.StatusOK {
		t.Fatalf("GET %s = %d: %s", target, w.Code, w.Body)
	}
	return parseFeed(t, w.Body.Bytes())
}

func TestOPDS_goldenFeeds(t *testing.T) {
	e := newEnv(t, withOPDS())
	for _, tc := range []struct{ name, target, contentType string }{
		{"catalog", opdsCatalogURL, "application/atom+xml;profile=opds-catalog;kind=navigation"},
		{"series", "/opds/v1.2/roots/" + rootName, "application/atom+xml;profile=opds-catalog;kind=navigation"},
		{"books", "/opds/v1.2/series/" + e.seriesFolderID, "application/atom+xml;profile=opds-catalog;kind=acquisition"},
		{"books_pdf", "/opds/v1.2/series/" + e.seriesPDFID, "application/atom+xml;profile=opds-catalog;kind=acquisition"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := e.get(tc.target)
			if w.Code != http.StatusOK {
				t.Fatalf("GET %s = %d: %s", tc.target, w.Code, w.Body)
			}
			if got := w.Header().Get("Content-Type"); got != tc.contentType {
				t.Errorf("Content-Type = %q, want %q", got, tc.contentType)
			}
			parseFeed(t, w.Body.Bytes())

			path := filepath.Join("testdata", "opds", tc.name+".xml")
			if *update {
				if err := os.WriteFile(path, w.Body.Bytes(), 0o644); err != nil {
					t.Fatal(err)
				}
				return
			}
			want, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(want, w.Body.Bytes()) {
				t.Errorf("%s differs.\n--- want ---\n%s\n--- got ---\n%s", path, want, w.Body)
			}
		})
	}
}

func opdsPaths(e *env) []string {
	return []string{
		opdsCatalogURL,
		"/opds/v1.2/roots/" + rootName,
		"/opds/v1.2/series/" + e.seriesFolderID,
		"/opds/v1.2/series/" + e.seriesFolderID + "/cover",
		"/opds/v1.2/books/" + e.bookZipID + "/cover",
		"/opds/v1.2/books/" + e.bookZipID + "/pages/0",
	}
}

func TestOPDS_switchAndAuthMode(t *testing.T) {

	for _, tc := range []struct {
		name      string
		opts      []envOption
		want      int
		code      string
		challenge bool
	}{
		{"no auth, off", nil, http.StatusNotFound, CodeNotFound, false},
		{"no auth, on", []envOption{withOPDS()}, http.StatusOK, "", false},
		{"password, off", []envOption{withPassword("pw")}, http.StatusUnauthorized, CodeUnauthorized, false},
		{"password, on", []envOption{withPassword("pw"), withOPDS()}, http.StatusUnauthorized, CodeUnauthorized, true},
		{"oidc, off", []envOption{withOIDC(newOIDCFixture(t))}, http.StatusUnauthorized, CodeUnauthorized, false},
		{"oidc, on", []envOption{withOIDC(newOIDCFixture(t)), withOPDS()}, http.StatusUnauthorized, CodeUnauthorized, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t, append(tc.opts, withStatic())...)
			for _, p := range opdsPaths(e) {
				w := e.get(p)
				if tc.want == http.StatusOK {
					if w.Code != http.StatusOK {
						t.Errorf("%s = %d, want 200: %s", p, w.Code, w.Body)
					}
					continue
				}
				errorBody(t, w, tc.want, tc.code)
				if got := w.Header().Get("WWW-Authenticate") != ""; got != tc.challenge {
					t.Errorf("%s: WWW-Authenticate present = %t, want %t", p, got, tc.challenge)
				}
			}
		})
	}
}

func withBasic(password string) func(*http.Request) {
	return func(r *http.Request) { r.SetBasicAuth("anyone", password) }
}

func TestOPDS_basicOpensFeedsCoversAndPages(t *testing.T) {
	for _, base := range []string{"", "/reader"} {
		e := newEnv(t, withPassword("pw"), withOPDS(), withStatic(), withBasePath(base))
		for _, p := range opdsPaths(e) {
			for name, mutate := range map[string]func(*http.Request){
				"none":    func(*http.Request) {},
				"wrong":   withBasic("nope"),
				"browser": func(r *http.Request) { r.Header.Set("Accept", "text/html") },
			} {
				e.srv.auth = freshPassword(t, "pw")
				w := e.get(base+p, mutate)
				errorBody(t, w, http.StatusUnauthorized, CodeUnauthorized)
				if got := w.Header().Get("WWW-Authenticate"); got != `Basic realm="SHELF OPDS", charset="UTF-8"` {
					t.Errorf("%s with %s credentials: WWW-Authenticate = %q", p, name, got)
				}
			}
			for _, m := range []string{http.MethodGet, http.MethodHead} {
				w := e.do(m, base+p, nil, withBasic("pw"))
				if w.Code != http.StatusOK {
					t.Errorf("%s %s = %d: %s", m, p, w.Code, w.Body)
				}
				// `public` would let a shared cache hand it to anyone
				// (RFC 9111 §3.5).
				if cc := w.Header().Get("Cache-Control"); !strings.Contains(cc, "private") || strings.Contains(cc, "public") {
					t.Errorf("%s %s: Cache-Control = %q", m, p, cc)
				}
			}
		}
	}
}

func TestOPDS_basicOpensNothingElse(t *testing.T) {
	for _, tc := range []struct {
		name string
		opts []envOption
	}{
		{"on", []envOption{withPassword("pw"), withOPDS()}},
		{"off", []envOption{withPassword("pw")}},
	} {
		e := newEnv(t, append(tc.opts, withStatic())...)
		paths := []string{
			"/", "/index.html", "/library", "/opds", "/opdsx/", "/OPDS/v1.2/catalog", "/%6fpds/v1.2/catalog",
			"/api/series", "/api/roots", "/api/settings", "/api/opds/v1.2/catalog",
			"/api/books/" + e.bookZipID + "/pages/1",
			"/api/series/" + e.seriesFolderID + "/cover",
		}
		if tc.name == "off" {
			paths = append(paths, opdsPaths(e)...)
		}
		for _, p := range paths {
			w := e.get(p, withBasic("pw"))
			if w.Code != http.StatusUnauthorized || w.Header().Get("WWW-Authenticate") != "" {
				t.Errorf("%s: GET %s with Basic = %d, WWW-Authenticate %q; want the plain 401", tc.name, p, w.Code, w.Header().Get("WWW-Authenticate"))
			}
		}
	}

	// A path that passes the gate as /opds/ must not be routed elsewhere.
	e := newEnv(t, withPassword("pw"), withOPDS(), withStatic())
	for _, p := range []string{"/opds/../api/series", "/opds/%2e%2e/api/series", "/opds/..%2fapi/series", "/opds//api/series"} {
		w := e.get(p, withBasic("pw"))
		if w.Code == http.StatusOK || strings.Contains(w.Body.String(), "items") {
			t.Errorf("GET %s with Basic = %d: %s", p, w.Code, w.Body)
		}
		if to := w.Header().Get("Location"); to != "" {
			if w := e.get(to, withBasic("pw")); w.Code == http.StatusOK {
				t.Errorf("GET %s redirects to %s, which Basic opens", p, to)
			}
		}
	}
}

func TestOPDS_basicFailuresAreLimitedApartFromTheLogin(t *testing.T) {
	e := newEnv(t, withPassword("pw"), withOPDS())
	const login = `{"password":"pw"}`
	if w := e.get(opdsCatalogURL, withBasic("pw")); w.Code != http.StatusOK {
		t.Fatalf("the reader's first request = %d", w.Code)
	}
	for range auth.LoginBurst {
		errorBody(t, e.get(opdsCatalogURL, withBasic("nope")), http.StatusUnauthorized, CodeUnauthorized)
	}
	w := e.get(opdsCatalogURL, withBasic("nope"))
	errorBody(t, w, http.StatusTooManyRequests, CodeRateLimited)
	if n, err := strconv.Atoi(w.Header().Get("Retry-After")); err != nil || n < 1 || n > 12 {
		t.Errorf("Retry-After = %q, want 1 to 12 seconds", w.Header().Get("Retry-After"))
	}
	if w := e.get(opdsCatalogURL, withBasic("pw")); w.Code != http.StatusOK {
		t.Errorf("the verified reader = %d while the address is limited", w.Code)
	}
	if w := e.jsonBody(http.MethodPost, "/api/auth/login", login); w.Code != http.StatusNoContent {
		t.Errorf("the web login = %d while readers are limited", w.Code)
	}
}

func TestOPDS_theSessionCookieStillOpensIt(t *testing.T) {
	e := newEnv(t, withPassword("pw"), withOPDS())
	login := e.jsonBody(http.MethodPost, "/api/auth/login", `{"password":"pw"}`)
	if w := e.get(opdsCatalogURL, func(r *http.Request) { r.AddCookie(login.Result().Cookies()[0]) }); w.Code != http.StatusOK {
		t.Errorf("= %d", w.Code)
	}
}

func freshPassword(t *testing.T, password string) *auth.Authenticator {
	t.Helper()
	hash, err := passwordHash(password)
	if err != nil {
		t.Fatal(err)
	}
	a, err := auth.New(auth.Options{
		PasswordHash: hash, SessionKey: make([]byte, auth.KeyLength),
		Sleep: func(time.Duration) {}, Logger: discard(),
	})
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestOPDS_signedInWhileOffIs404(t *testing.T) {
	e, f := newOIDCEnv(t)
	b := newBrowser()
	f.login(e, b, subReader)
	errorBody(t, b.get(e, opdsCatalogURL), http.StatusNotFound, CodeNotFound)
}

func TestOPDS_onlyGETAndHEAD(t *testing.T) {
	e := newEnv(t, withOPDS())
	for _, p := range []string{
		opdsCatalogURL,
		"/opds/v1.2/roots/" + rootName,
		"/opds/v1.2/series/" + e.seriesFolderID,
		"/opds/v1.2/series/" + e.seriesFolderID + "/cover",
		"/opds/v1.2/books/" + e.bookZipID + "/cover",
		"/opds/v1.2/books/" + e.bookZipID + "/pages/0",
	} {
		for _, m := range []string{http.MethodGet, http.MethodHead} {
			if w := e.do(m, p, nil); w.Code != http.StatusOK {
				t.Errorf("%s %s = %d, want 200", m, p, w.Code)
			}
		}
		for _, m := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
			w := e.do(m, p, nil)
			errorBody(t, w, http.StatusMethodNotAllowed, CodeBadRequest)
			if got := w.Header().Get("Allow"); got != "GET, HEAD" {
				t.Errorf("%s %s: Allow = %q", m, p, got)
			}
		}
	}
}

func TestOPDS_unknownTargets(t *testing.T) {
	e := newEnv(t, withOPDS(), withStatic())
	missing := strings.Repeat("a", 16)
	for _, tc := range []struct {
		target string
		want   int
	}{
		{"/opds/v1.2/nothing", http.StatusNotFound},
		{"/opds/v1.2/roots/nowhere", http.StatusNotFound},
		{"/opds/v1.2/roots/" + rootName + "?offset=x", http.StatusBadRequest},
		{"/opds/v1.2/roots/" + rootName + "?offset=-1", http.StatusBadRequest},
		{"/opds/v1.2/series/" + missing, http.StatusNotFound},
		{"/opds/v1.2/series/..%2F..%2Fetc", http.StatusBadRequest},
		{"/opds/v1.2/series/" + missing + "/cover", http.StatusNotFound},
		{"/opds/v1.2/books/" + missing + "/cover", http.StatusNotFound},
		{"/opds/v1.2/books/" + missing + "/pages/0", http.StatusNotFound},
		{"/opds/v1.2/books/etc/pages/0", http.StatusBadRequest},
	} {
		if w := e.get(tc.target); w.Code != tc.want || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
			t.Errorf("%s = %d %s, want %d and the JSON envelope", tc.target, w.Code, w.Header().Get("Content-Type"), tc.want)
		}
	}
}

// A root removed from the running server leaves the API at once (A-11 R1), and
// the catalogue must not keep a door to it.
func TestOPDS_removedRootIsGone(t *testing.T) {
	e := newEnv(t, withOPDS())
	e.srv.removedMu.Lock()
	e.srv.removedRoots = map[string]struct{}{rootName: {}}
	e.srv.removedMu.Unlock()

	if got := getFeed(t, e, opdsCatalogURL).titles(); len(got) != 0 {
		t.Errorf("the catalogue still lists %v", got)
	}
	errorBody(t, e.get("/opds/v1.2/roots/"+rootName), http.StatusNotFound, CodeNotFound)
	errorBody(t, e.get("/opds/v1.2/series/"+e.seriesFolderID), http.StatusNotFound, CodeNotFound)
}

func TestXMLText_anyNameSurvivesAStandardParser(t *testing.T) {
	for _, tc := range []struct{ name, in, want string }{
		{"plain Korean", "군계(軍鷄) 01권", "군계(軍鷄) 01권"},
		{"markup", `<b>&amp; "x" 'y' ]]>`, `<b>&amp; "x" 'y' ]]>`},
		{"tab and newline", "a\tb\nc", "a\tb\nc"},
		{"control characters", "a\x00b\x1bc\x0b", "a\uFFFDb\uFFFDc\uFFFD"},
		{"noncharacters", "a\uFFFEb\uFFFFc", "a\uFFFDb\uFFFDc"},
		{"invalid UTF-8", "a\xc7\xd1b\xff", "a\uFFFD\uFFFDb\uFFFD"},
		{"encoded surrogate", "a\xed\xa0\x80b", "a\uFFFD\uFFFD\uFFFDb"},
		{"astral", "𠮷😀", "𠮷😀"},
		{"a real U+FFFD", "a\uFFFDb", "a\uFFFDb"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := parseFeed(t, atomFeed{
				title:   tc.in,
				links:   []atomLink{{rel: "self", href: tc.in}},
				entries: []atomEntry{{title: tc.in, content: tc.in}},
			}.xml())
			if got.Title != tc.want || got.Entries[0].Title != tc.want {
				t.Errorf("titles = %q, %q, want %q", got.Title, got.Entries[0].Title, tc.want)
			}
			if h := got.Links[0].Href; !strings.ContainsAny(tc.in, "\t\n") && h != tc.want {
				t.Errorf("href = %q, want %q", h, tc.want)
			}
		})
	}
}

// addSeries writes one-volume series that share the fixture ZIP's pages.
func addSeries(t *testing.T, e *env, series []index.Series, book func(i int) index.Book) {
	t.Helper()
	ctx := t.Context()
	w := e.idx.Writer(index.WriterOptions{})
	defer func() { _ = w.Close() }()
	for i, s := range series {
		s.ID = ids.SeriesID(rootName, s.RelPath)
		s.RootName, s.SortKey, s.SearchKey = rootName, natsort.Key(s.DisplayName), s.DisplayName
		s.Kind, s.BookCount, s.ScanGen = "folder", 1, 1
		if err := w.UpsertSeries(ctx, s); err != nil {
			t.Fatal(err)
		}
		b := book(i)
		b.ID, b.SeriesID = ids.BookID(rootName, b.RelPath), s.ID
		b.RootName, b.SortKey, b.Ord = rootName, natsort.Key(b.DisplayName), i
		b.Kind, b.ContentVersion, b.DimsState, b.ScanGen = "zip", cvZip, "none", 1
		if err := w.UpsertBook(ctx, b); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Flush(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestOPDS_everySeriesIsReachedThroughNextOnce(t *testing.T) {
	e := newEnv(t, withOPDS())
	const extra = 117
	series := make([]index.Series, extra)
	want := []string{seriesFolderPath, seriesCloverPath, seriesSalvagedPath, seriesPDFPath}
	for i := range series {
		name := fmt.Sprintf("연재 %03d & <권>", i)
		series[i] = index.Series{RelPath: name, DisplayName: name, PageCount: 3, Status: "ok"}
		want = append(want, name)
	}
	addSeries(t, e, series, func(i int) index.Book {
		return index.Book{RelPath: series[i].RelPath + "/1.zip", DisplayName: "1.zip", PageCount: 3, Status: "ok"}
	})

	var got []string
	feeds := 0
	for next := "/opds/v1.2/roots/" + rootName; next != ""; feeds++ {
		if feeds > 10 {
			t.Fatal("rel=next does not end")
		}
		f := getFeed(t, e, next)
		if self := linkHref(f.Links, "self"); self != next {
			t.Errorf("self = %q, want %q", self, next)
		}
		if len(f.Entries) > 50 {
			t.Errorf("%s has %d entries, want at most 50", next, len(f.Entries))
		}
		got = append(got, f.titles()...)
		next = linkHref(f.Links, "next")
	}
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("walking rel=next gave %d series, want %d, each once\n got %q\nwant %q", len(got), len(want), got, want)
	}
	if feeds != 3 {
		t.Errorf("%d feeds for %d series, want 3", feeds, extra+5)
	}
}

func TestOPDS_exactlyOneFullPageHasNoNext(t *testing.T) {
	e := newEnv(t, withOPDS())
	series := make([]index.Series, 45) // the fixture library already has five
	for i := range series {
		name := fmt.Sprintf("연재 %03d", i)
		series[i] = index.Series{RelPath: name, DisplayName: name, PageCount: 3, Status: "ok"}
	}
	addSeries(t, e, series, func(i int) index.Book {
		return index.Book{RelPath: series[i].RelPath + "/1.zip", DisplayName: "1.zip", PageCount: 3, Status: "ok"}
	})
	if next := linkHref(getFeed(t, e, "/opds/v1.2/roots/"+rootName).Links, "next"); next != "" {
		t.Errorf("next = %q after the last series", next)
	}
}

func TestOPDS_volumesThatCannotBeOpenedAreLeftOut(t *testing.T) {
	e := newEnv(t, withOPDS())
	setBookStatus(t, e, e.bookDirID, "encrypted", "password-protected")

	if got := getFeed(t, e, "/opds/v1.2/series/"+e.seriesFolderID).titles(); !slices.Equal(got, []string{"군계(軍鷄) 01권.zip"}) {
		t.Errorf("volumes = %q, want only the readable one", got)
	}
	if got := getFeed(t, e, "/opds/v1.2/series/"+e.seriesBrokenID).titles(); len(got) != 0 {
		t.Errorf("a volume with no pages is listed: %q", got)
	}
	root := getFeed(t, e, "/opds/v1.2/roots/"+rootName)
	// The index counts the hidden volume too, so a count here would promise one
	// the series feed does not have.
	for _, s := range root.Entries {
		if s.Content != nil && strings.ContainsAny(*s.Content, "0123456789") {
			t.Errorf("%s says %q next to a feed that leaves volumes out", s.Title, *s.Content)
		}
	}
	all := root.titles()
	if slices.Contains(all, seriesBrokenPath) {
		t.Errorf("a series with no readable page is listed: %q", all)
	}
	// E-54: damaged, but its pages are served.
	if !slices.Contains(all, seriesSalvagedPath) {
		t.Errorf("the salvaged series is missing: %q", all)
	}

	for _, p := range []string{"/pages/0", "/cover"} {
		w := e.get("/opds/v1.2/books/" + e.bookDirID + p)
		errorBody(t, w, http.StatusNotFound, CodeNotFound)
	}
}

func TestOPDS_pagesAre0Based(t *testing.T) {
	e := newEnv(t, withOPDS())
	base := "/opds/v1.2/books/" + e.bookZipID + "/pages/"
	for i, want := range e.zipPayloads {
		w := e.get(fmt.Sprint(base, i))
		if w.Code != http.StatusOK || !bytes.Equal(w.Body.Bytes(), want) {
			t.Errorf("pages/%d = %d with %d bytes, want archive member %d", i, w.Code, w.Body.Len(), i+1)
		}
		api := e.get(fmt.Sprint("/api/books/", e.bookZipID, "/pages/", i+1))
		if got, want := w.Header().Get("ETag"), api.Header().Get("ETag"); got != want || got == "" {
			t.Errorf("pages/%d ETag = %q, /api says %q", i, got, want)
		}
	}
	for _, tc := range []struct {
		n    string
		want int
	}{
		{fmt.Sprint(len(e.zipPayloads)), http.StatusNotFound},
		{"-1", http.StatusNotFound},
		{"-2", http.StatusNotFound},
		{"9223372036854775807", http.StatusNotFound},
		{"one", http.StatusBadRequest},
		{"1.5", http.StatusBadRequest},
	} {
		if w := e.get(base + tc.n); w.Code != tc.want {
			t.Errorf("pages/%s = %d, want %d: %s", tc.n, w.Code, tc.want, w.Body)
		}
	}
}

type readRecorder struct {
	mu    sync.Mutex
	spans [][2]int64
}

func (r *readRecorder) take() [][2]int64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	s := r.spans
	r.spans = nil
	return s
}

func (r *readRecorder) wrap(next openpool.OpenFunc) openpool.OpenFunc {
	return func(path string) (openpool.File, error) {
		f, err := next(path)
		if err != nil {
			return nil, err
		}
		return recordedFile{f, r}, nil
	}
}

type recordedFile struct {
	openpool.File
	r *readRecorder
}

func (f recordedFile) ReadAt(p []byte, off int64) (int, error) {
	f.r.mu.Lock()
	f.r.spans = append(f.r.spans, [2]int64{off, off + int64(len(p))})
	f.r.mu.Unlock()
	return f.File.ReadAt(p, off)
}

// FR-SRV-002, NFR-PRF-006: one page costs its own 30-byte local header and its
// own compressed bytes, nothing else in the container.
func TestOPDS_aPageReadsOnlyItsOwnEntry(t *testing.T) {
	rec := &readRecorder{}
	e := newEnv(t, withOPDS(), withOpener(rec.wrap))
	raw, err := os.ReadFile(filepath.Join(e.media, filepath.FromSlash(bookZipPath)))
	if err != nil {
		t.Fatal(err)
	}
	for i, p := range e.zipPages {
		rec.take()
		if w := e.get(fmt.Sprintf("/opds/v1.2/books/%s/pages/%d", e.bookZipID, i)); w.Code != http.StatusOK {
			t.Fatalf("pages/%d = %d", i, w.Code)
		}
		hdr := raw[p.LocalHdrOff:]
		end := p.LocalHdrOff + 30 + int64(binary.LittleEndian.Uint16(hdr[26:])) +
			int64(binary.LittleEndian.Uint16(hdr[28:])) + p.CompSize
		var total int64
		for _, s := range rec.take() {
			total += s[1] - s[0]
			if s[0] < p.LocalHdrOff || s[1] > end {
				t.Errorf("pages/%d read [%d, %d), outside its entry [%d, %d)", i, s[0], s[1], p.LocalHdrOff, end)
			}
		}
		if want := 30 + p.CompSize; total != want {
			t.Errorf("pages/%d read %d bytes, want %d", i, total, want)
		}
	}
}

// coldWitness counts the lookups that found no thumbnail yet.
type coldWitness struct {
	Thumbs
	queued atomic.Int32
}

func (c *coldWitness) Get(ctx context.Context, req thumbs.Request) (thumbs.Result, error) {
	res, err := c.Thumbs.Get(ctx, req)
	if errors.Is(err, thumbs.ErrQueued) {
		c.queued.Add(1)
	}
	return res, err
}

func TestOPDS_coldCoverWaitsForTheJPEG(t *testing.T) {
	e := newEnv(t, withOPDS())
	cold := &coldWitness{Thumbs: e.dims}
	e.srv.thumbs = cold
	for _, p := range []string{
		"/opds/v1.2/books/" + e.bookCloverID + "/cover?w=240",
		"/opds/v1.2/series/" + e.seriesCloverID + "/cover?w=640",
		"/opds/v1.2/series/" + e.seriesFolderID + "/cover?w=240",
	} {
		cold.queued.Store(0)
		w := e.get(p)
		if cold.queued.Load() == 0 {
			t.Errorf("%s: the cover was already cached, so this proves nothing about waiting", p)
		}
		if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/jpeg" {
			t.Fatalf("%s = %d %s", p, w.Code, w.Header().Get("Content-Type"))
		}
		if w.Header().Get("Retry-After") != "" {
			t.Errorf("%s: a finished cover still says Retry-After", p)
		}
		if _, err := jpeg.Decode(w.Body); err != nil {
			t.Errorf("%s: %v", p, err)
		}
	}
}

// neverReady is a thumbnail cache whose workers are behind.
type neverReady struct {
	Thumbs
	asked chan struct{}
}

func (n neverReady) Get(context.Context, thumbs.Request) (thumbs.Result, error) {
	select {
	case n.asked <- struct{}{}:
	default:
	}
	return thumbs.Result{}, thumbs.ErrQueued
}

func TestOPDS_coverThatNeverComesIs202AfterTheWait(t *testing.T) {
	e := newEnv(t, withOPDS())
	if e.srv.opdsCoverWait != 10*time.Second {
		t.Errorf("the wait is %v, want the 10 s of E-76 §2.3", e.srv.opdsCoverWait)
	}
	e.srv.thumbs = neverReady{e.dims, make(chan struct{}, 1)}
	e.srv.opdsCoverWait = 120 * time.Millisecond

	start := time.Now()
	w := e.get("/opds/v1.2/books/" + e.bookCloverID + "/cover")
	if took := time.Since(start); took < e.srv.opdsCoverWait {
		t.Errorf("answered after %v, before the wait was over", took)
	}
	if w.Code != http.StatusAccepted || w.Body.Len() != 0 || w.Header().Get("Retry-After") != "1" {
		t.Errorf("= %d, %d bytes, Retry-After %q; want the 202 of arch §7.5", w.Code, w.Body.Len(), w.Header().Get("Retry-After"))
	}
}

func TestOPDS_coverWaitEndsWithTheConnectionAndHoldsNoServingSlot(t *testing.T) {
	e := newEnv(t, withOPDS())
	nr := neverReady{e.dims, make(chan struct{}, 1)}
	e.srv.thumbs = nr
	e.srv.opdsCoverWait = time.Hour
	e.srv.pageSem = make(chan struct{}, 1)

	srv := httptest.NewServer(e.srv)
	defer srv.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/opds/v1.2/books/"+e.bookCloverID+"/cover", nil)
	if err != nil {
		t.Fatal(err)
	}
	gone := make(chan error, 1)
	go func() {
		resp, err := http.DefaultClient.Do(req)
		if err == nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			_ = resp.Body.Close()
		}
		gone <- err
	}()
	<-nr.asked
	<-nr.asked // a second look: the request is in the wait, not on its way in

	page := make(chan int, 1)
	go func() { page <- e.get("/opds/v1.2/books/" + e.bookZipID + "/pages/0").Code }()
	select {
	case code := <-page:
		if code != http.StatusOK {
			t.Errorf("a page during the wait = %d", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the waiting cover holds the serving slot")
	}

	cancel()
	if err := <-gone; err == nil {
		t.Fatal("the request finished before it was cancelled")
	}
	closed := make(chan struct{})
	go func() { srv.Close(); close(closed) }() // returns once no handler is running
	select {
	case <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("the wait outlived its connection")
	}
}

func TestOPDS_undecodableCoverIsNotWaitedFor(t *testing.T) {
	e := newEnv(t, withOPDS())
	e.srv.thumbs = undecodable{e.dims}
	e.srv.opdsCoverWait = time.Hour
	errorBody(t, e.get("/opds/v1.2/books/"+e.bookCloverID+"/cover"), http.StatusUnprocessableEntity, CodeThumbUnavailable)
}

type undecodable struct{ Thumbs }

func (undecodable) Get(context.Context, thumbs.Request) (thumbs.Result, error) {
	return thumbs.Result{}, thumbs.ErrUndecodable
}

func TestOPDS_everyHrefCarriesTheBasePathAndOpens(t *testing.T) {
	e := newEnv(t, withOPDS(), withBasePath("/reader"))
	seen := map[string]bool{}
	var walk func(target string)
	walk = func(target string) {
		if seen[target] {
			return
		}
		seen[target] = true
		f := getFeed(t, e, target)
		links := slices.Clone(f.Links)
		for _, en := range f.Entries {
			links = append(links, en.Links...)
		}
		for _, l := range links {
			if !strings.HasPrefix(l.Href, "/reader/opds/v1.2/") {
				t.Errorf("%s: href %q does not start with /reader/opds/", target, l.Href)
				continue
			}
			if strings.Contains(l.Href, "v=") && strings.Contains(l.Href, "/pages/") {
				t.Errorf("%s: page href %q carries a version", target, l.Href)
			}
			if strings.HasPrefix(l.Type, "application/atom+xml") {
				walk(l.Href)
				continue
			}
			if strings.Contains(l.Href, e.bookPDFID) || strings.Contains(l.Href, e.seriesPDFID) {
				continue // this fixture's PDF is a stub
			}
			for _, n := range []int{0, l.Count - 1} {
				href := strings.ReplaceAll(l.Href, "{pageNumber}", fmt.Sprint(max(n, 0)))
				if w := e.get(href); w.Code != http.StatusOK {
					t.Errorf("%s = %d: %s", href, w.Code, w.Body)
				}
			}
		}
	}
	walk("/reader" + opdsCatalogURL)
	if len(seen) < 6 {
		t.Errorf("only %d feeds were reached: %v", len(seen), seen)
	}
}

func TestOPDS_nextCarriesTheBasePath(t *testing.T) {
	e := newEnv(t, withOPDS(), withBasePath("/reader"))
	series := make([]index.Series, 60)
	for i := range series {
		name := fmt.Sprintf("연재 %03d", i)
		series[i] = index.Series{RelPath: name, DisplayName: name, PageCount: 3, Status: "ok"}
	}
	addSeries(t, e, series, func(i int) index.Book {
		return index.Book{RelPath: series[i].RelPath + "/1.zip", DisplayName: "1.zip", PageCount: 3, Status: "ok"}
	})
	next := linkHref(getFeed(t, e, "/reader/opds/v1.2/roots/"+rootName).Links, "next")
	if want := "/reader/opds/v1.2/roots/" + rootName + "?offset=50"; next != want {
		t.Fatalf("next = %q, want %q", next, want)
	}
	if got := len(getFeed(t, e, next).Entries); got != 15 {
		t.Errorf("the second page has %d series, want the last 15 of 65", got)
	}
}

func TestOPDS_readingThroughItRecordsNoProgress(t *testing.T) {
	e := newEnv(t, withOPDS())
	before := e.get("/api/series/" + e.seriesCloverID).Body.String()
	for i := range e.zipPayloads {
		e.get(fmt.Sprintf("/opds/v1.2/books/%s/pages/%d", e.bookCloverID, i))
	}
	if after := e.get("/api/series/" + e.seriesCloverID).Body.String(); after != before {
		t.Errorf("reading changed the series:\n%s\n%s", before, after)
	}
}
