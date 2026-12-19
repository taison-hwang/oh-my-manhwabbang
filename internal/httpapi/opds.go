package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"shelf/internal/archive"
	"shelf/internal/config"
	"shelf/internal/index"
	"shelf/internal/source"
	"shelf/internal/thumbs"
)

const (
	opdsBase     = "/opds/v1.2"
	opdsCatalog  = opdsBase + "/catalog"
	opdsPageSize = 50

	opdsCoverWaitDefault = 10 * time.Second
	opdsCoverPoll        = 50 * time.Millisecond
)

// opdsRoutes registers amendment A-26 (arch §7.14, ruling E-76). The catch-all
// stands even when the catalogue is off: a reader pointed at a server without
// it must get a 404, not the SPA's index.html.
func (s *Server) opdsRoutes(mux *http.ServeMux) {
	mux.Handle("/opds/", s.h(func(_ http.ResponseWriter, r *http.Request) error {
		return notFound("no such endpoint: %s", r.URL.Path)
	}))
	if !s.cfg.OPDS.Enabled {
		return
	}
	mux.Handle(opdsCatalog, s.get(s.handleOPDSCatalog))
	mux.Handle(opdsBase+"/roots/{name}", s.get(s.handleOPDSRoot))
	mux.Handle(opdsBase+"/series/{sid}", s.get(s.handleOPDSSeries))
	mux.Handle(opdsBase+"/series/{sid}/cover", s.get(s.handleOPDSSeriesCover))
	mux.Handle(opdsBase+"/books/{bid}/cover", s.get(s.handleOPDSBookCover))
	mux.Handle(opdsBase+"/books/{bid}/pages/{n}", s.get(s.handleOPDSPage))
}

// opdsRoot is a collection: a root this process has open and the index knows.
type opdsRoot struct {
	config.Root
	updated time.Time
}

func (r opdsRoot) id() string   { return "urn:shelf:root:" + r.Name }
func (r opdsRoot) path() string { return opdsBase + "/roots/" + url.PathEscape(r.Name) }

func (s *Server) opdsRoots(ctx context.Context) ([]opdsRoot, error) {
	if s.idx == nil {
		return nil, unavailable("the catalogue is not available")
	}
	rows, err := s.idx.ListRoots(ctx)
	if err != nil {
		return nil, internalErr(err)
	}
	var out []opdsRoot
	for _, row := range rows {
		root, ok := s.rootByName(row.Name)
		if !ok || !root.Enabled || s.rootIsRemoved(row.Name) {
			continue
		}
		updated := s.started
		if row.LastScanEnd != nil {
			updated = time.Unix(*row.LastScanEnd, 0)
		}
		out = append(out, opdsRoot{root, updated})
	}
	return out, nil
}

func (s *Server) opdsRootByName(ctx context.Context, name string) (opdsRoot, error) {
	roots, err := s.opdsRoots(ctx)
	if err != nil {
		return opdsRoot{}, err
	}
	for _, root := range roots {
		if root.Name == name {
			return root, nil
		}
	}
	return opdsRoot{}, notFound("no collection %q", name)
}

func (s *Server) handleOPDSCatalog(w http.ResponseWriter, r *http.Request) error {
	roots, err := s.opdsRoots(r.Context())
	if err != nil {
		return err
	}
	f := atomFeed{id: "urn:shelf:catalog", title: "SHELF", updated: s.started}
	for _, root := range roots {
		if root.updated.After(f.updated) {
			f.updated = root.updated
		}
		f.entries = append(f.entries, atomEntry{
			id: root.id(), title: root.DisplayName(), updated: root.updated,
			links: []atomLink{{rel: "subsection", typ: opdsNavigation, href: s.base + root.path()}},
		})
	}
	s.writeFeed(w, opdsNavigation, opdsCatalog, f)
	return nil
}

func (s *Server) handleOPDSRoot(w http.ResponseWriter, r *http.Request) error {
	r, err := s.scoped(r)
	if err != nil {
		return err
	}
	root, err := s.opdsRootByName(r.Context(), r.PathValue("name"))
	if err != nil {
		return err
	}
	offset, err := queryInt(r, "offset", 0, 0, maxOffset)
	if err != nil {
		return err
	}
	list, err := s.idx.ListSeries(r.Context(), index.SeriesFilter{
		Roots: []string{root.Name}, Offset: offset, Limit: opdsPageSize,
	})
	if err != nil {
		return internalErr(err)
	}

	f := atomFeed{id: root.id(), title: root.DisplayName(), updated: root.updated}
	for _, row := range list.Items {
		// Not `status=ok`: a damaged series may still have readable pages (E-54).
		if row.PageCount <= 0 {
			continue
		}
		self := s.base + opdsBase + "/series/" + row.ID
		e := atomEntry{
			id: "urn:shelf:series:" + row.ID, title: row.DisplayName, updated: time.Unix(row.Mtime, 0),
			content: fmt.Sprintf("%d권", row.BookCount),
			links:   []atomLink{{rel: "subsection", typ: opdsAcquisition, href: self}},
		}
		if row.CoverKind != "" {
			e.links = append(e.links, opdsCoverLinks(self)...)
		}
		f.entries = append(f.entries, e)
	}
	self := root.path()
	// The offset counts index rows, not entries, so a left-out series shifts
	// nothing on the pages after it.
	if next := offset + len(list.Items); len(list.Items) > 0 && next < list.Total {
		f.links = append(f.links, atomLink{rel: "next", typ: opdsNavigation,
			href: s.base + self + "?offset=" + strconv.Itoa(next)})
	}
	if offset > 0 {
		self += "?offset=" + strconv.Itoa(offset)
	}
	s.writeFeed(w, opdsNavigation, self, f)
	return nil
}

func (s *Server) handleOPDSSeries(w http.ResponseWriter, r *http.Request) error {
	r, err := s.scoped(r)
	if err != nil {
		return err
	}
	if s.idx == nil {
		return unavailable("the catalogue is not available")
	}
	sid, err := pathID(r, "sid")
	if err != nil {
		return err
	}
	detail, err := s.idx.GetSeries(r.Context(), sid)
	if errors.Is(err, index.ErrNotFound) {
		return notFound("no series with id %s", sid)
	}
	if err != nil {
		return internalErr(err)
	}
	if _, err := s.opdsRootByName(r.Context(), detail.RootName); err != nil {
		return err
	}

	f := atomFeed{id: "urn:shelf:series:" + sid, title: detail.DisplayName, updated: time.Unix(detail.Mtime, 0)}
	for _, b := range detail.Books {
		if b.PageCount <= 0 || b.Status == string(archive.StatusEncrypted) {
			continue
		}
		book := s.base + opdsBase + "/books/" + b.ID
		page := book + "/pages/{pageNumber}"
		if b.Kind == string(source.KindPDF) {
			page += "?w={maxWidth}"
		}
		f.entries = append(f.entries, atomEntry{
			id: "urn:shelf:book:" + b.ID, title: b.DisplayName, updated: time.Unix(b.FileMtime, 0),
			content: fmt.Sprintf("%d쪽", b.PageCount),
			links: append(opdsCoverLinks(book), atomLink{
				rel: "http://vaemendis.net/opds-pse/stream", typ: "image/jpeg", href: page, pages: b.PageCount,
			}),
		})
	}
	s.writeFeed(w, opdsAcquisition, opdsBase+"/series/"+sid, f)
	return nil
}

func opdsCoverLinks(of string) []atomLink {
	return []atomLink{
		{rel: "http://opds-spec.org/image", typ: "image/jpeg", href: of + "/cover?w=640"},
		{rel: "http://opds-spec.org/image/thumbnail", typ: "image/jpeg", href: of + "/cover?w=240"},
	}
}

func (s *Server) writeFeed(w http.ResponseWriter, kind, self string, f atomFeed) {
	f.links = append([]atomLink{
		{rel: "self", typ: kind, href: s.base + self},
		{rel: "start", typ: opdsNavigation, href: s.base + opdsCatalog},
	}, f.links...)
	body := f.xml()
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	_, _ = w.Write(body)
}

// handleOPDSPage turns PSE's 0-based page number into §7.6's 1-based one and is
// that handler from there on.
func (s *Server) handleOPDSPage(w http.ResponseWriter, r *http.Request) error {
	raw := r.PathValue("n")
	n, err := strconv.Atoi(raw)
	if err != nil {
		return badParam("n", "page number must be an integer").withDetail("value", raw)
	}
	if n < 0 {
		return notFound("page numbers are 0-based; there is no page %d", n)
	}
	r.SetPathValue("n", strconv.Itoa(n+1))
	return s.handlePage(w, r)
}

func (s *Server) handleOPDSSeriesCover(w http.ResponseWriter, r *http.Request) error {
	req, mode, err := s.seriesCoverRequest(r)
	if err != nil {
		return err
	}
	return s.serveAwaitedThumb(w, r, req, mode)
}

func (s *Server) handleOPDSBookCover(w http.ResponseWriter, r *http.Request) error {
	b, err := s.coverBook(r)
	if err != nil {
		return err
	}
	if b.Status == string(archive.StatusEncrypted) {
		return notFound("book %s is password-protected", b.ID)
	}
	req, mode, err := s.bookCoverRequest(r)
	if err != nil {
		return err
	}
	return s.serveAwaitedThumb(w, r, req, mode)
}

// serveAwaitedThumb is serveThumb for a client that does not come back after a
// 202: OPDS readers draw the empty body as a missing cover. The image is still
// made by the thumbnail workers, and the wait holds no serving slot.
func (s *Server) serveAwaitedThumb(w http.ResponseWriter, r *http.Request, req thumbs.Request, mode cacheMode) error {
	ctx, cancel := context.WithTimeout(r.Context(), s.opdsCoverWait)
	defer cancel()
	tick := time.NewTicker(opdsCoverPoll)
	defer tick.Stop()
	for {
		if _, err := s.thumbs.Get(ctx, req); !errors.Is(err, thumbs.ErrQueued) {
			break
		}
		select {
		case <-ctx.Done():
			if r.Context().Err() != nil {
				return unavailable("the request was cancelled while waiting for a cover")
			}
			return s.serveThumb(w, r, req, mode)
		case <-tick.C:
		}
	}
	return s.serveThumb(w, r, req, mode)
}
