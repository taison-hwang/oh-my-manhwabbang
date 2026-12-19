package app

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"shelf/internal/testutil"
)

type opdsFeed struct {
	Links   []opdsLink `xml:"link"`
	Entries []struct {
		Title string     `xml:"title"`
		Links []opdsLink `xml:"link"`
	} `xml:"entry"`
}

type opdsLink struct {
	Rel   string `xml:"rel,attr"`
	Href  string `xml:"href,attr"`
	Count int    `xml:"http://vaemendis.net/opds-pse/ns count,attr"`
}

func fetch(t *testing.T, a *App, path string) []byte {
	t.Helper()
	resp, err := http.Get("http://" + a.Addr() + path)
	if err != nil {
		t.Fatalf("GET %s: %v", path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("GET %s = %d, %v: %s", path, resp.StatusCode, err, body)
	}
	return body
}

func fetchFeed(t *testing.T, a *App, path string) opdsFeed {
	t.Helper()
	var f opdsFeed
	body := fetch(t, a, path)
	if err := xml.Unmarshal(body, &f); err != nil {
		t.Fatalf("GET %s: %v\n%s", path, err, body)
	}
	return f
}

func hrefOf(t *testing.T, links []opdsLink, rel string) opdsLink {
	t.Helper()
	for _, l := range links {
		if l.Rel == rel {
			return l
		}
	}
	t.Fatalf("no rel=%q in %+v", rel, links)
	return opdsLink{}
}

// FR-SRV-001, FR-SRV-008 over every container this build reads: following the
// feeds from the catalogue yields the bytes that went into the container, in
// order, and the same bytes /api serves.
func TestApp_opds_everyFormatStreamsItsOriginalPages(t *testing.T) {
	const pages = 3
	page := func(format string, i int) []byte {
		// Compressible filler, so a deflated entry really is deflated.
		return append(testutil.TinyJPEG(t, 8+i, 12), strings.Repeat(fmt.Sprint(format, i), 400)...)
	}
	name := func(i int) string { return fmt.Sprintf("%03d.jpg", i+1) }
	var stored, deflated []testutil.Entry
	var rar4 []testutil.RAR4Entry
	var rar5 []testutil.RAR5Entry
	var hv3 []testutil.HV3Entry
	dir := map[string]any{}
	for i := range pages {
		stored = append(stored, testutil.Entry{Name: name(i), Data: page("stored", i)})
		deflated = append(deflated, testutil.Entry{Name: name(i), Data: page("deflated", i), Method: testutil.MethodDeflate})
		rar4 = append(rar4, testutil.RAR4Entry{Name: []byte(name(i)), Data: page("rar4", i)})
		rar5 = append(rar5, testutil.RAR5Entry{Name: []byte(name(i)), Data: page("rar5", i)})
		hv3 = append(hv3, testutil.HV3Entry{Name: name(i), Data: page("hv3", i)})
		dir[name(i)] = page("dir", i)
	}
	media := testutil.BuildTree(t, map[string]any{
		"stored":   map[string]any{"1.zip": testutil.BuildZIP(t, testutil.ZIPSpec{Entries: stored})},
		"deflated": map[string]any{"1.zip": testutil.BuildZIP(t, testutil.ZIPSpec{Entries: deflated})},
		"rar4":     map[string]any{"1.rar": testutil.BuildRAR4(t, testutil.RAR4Spec{Entries: rar4})},
		"rar5":     map[string]any{"1.rar": testutil.BuildRAR5(t, testutil.RAR5Spec{Entries: rar5})},
		"hv3":      map[string]any{"1.hv3": testutil.BuildHV3(t, testutil.HV3Spec{Entries: hv3})},
		"dir":      map[string]any{"1권": dir},
	})

	cfg := testConfig(t, media)
	cfg.OPDS.Enabled = true
	cfg.Server.BasePath = "/reader"
	a := newTestApp(t, cfg, false)
	scanNow(t, a, true)
	defer runApp(t, a)()

	catalog := fetchFeed(t, a, "/reader/opds/v1.2/catalog")
	if len(catalog.Entries) != 1 {
		t.Fatalf("%d collections, want 1", len(catalog.Entries))
	}
	seen := map[string]bool{}
	for _, series := range fetchFeed(t, a, hrefOf(t, catalog.Entries[0].Links, "subsection").Href).Entries {
		format := series.Title
		seen[format] = true
		t.Run(format, func(t *testing.T) {
			volumes := fetchFeed(t, a, hrefOf(t, series.Links, "subsection").Href).Entries
			if len(volumes) != 1 {
				t.Fatalf("%d volumes, want 1", len(volumes))
			}
			stream := hrefOf(t, volumes[0].Links, "http://vaemendis.net/opds-pse/stream")
			if stream.Count != pages {
				t.Fatalf("pse:count = %d, want %d", stream.Count, pages)
			}
			for i := range pages {
				href := strings.Replace(stream.Href, "{pageNumber}", fmt.Sprint(i), 1)
				got := fetch(t, a, href)
				if !bytes.Equal(got, page(format, i)) {
					t.Errorf("%s: %d bytes that are not page %d of the container", href, len(got), i+1)
				}
				book := strings.TrimSuffix(strings.TrimPrefix(href, "/reader/opds/v1.2/books/"), fmt.Sprint("/pages/", i))
				if api := fetch(t, a, fmt.Sprintf("/reader/api/books/%s/pages/%d", book, i+1)); !bytes.Equal(got, api) {
					t.Errorf("%s differs from what /api serves", href)
				}
			}
		})
	}
	if len(seen) != 6 {
		t.Errorf("the catalogue reached %v, want all six formats", seen)
	}
}
