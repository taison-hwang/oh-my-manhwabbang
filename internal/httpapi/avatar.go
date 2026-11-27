package httpapi

import (
	"errors"
	"io"
	"io/fs"
	"net/http"

	"shelf/internal/principal"
)

// handleOwnAvatar is `GET /api/auth/avatar` (ruling E-80): the signed-in
// user's own stored avatar.
func (s *Server) handleOwnAvatar(w http.ResponseWriter, r *http.Request) error {
	if s.oidc == nil {
		return notFound("no such endpoint: %s", r.URL.Path)
	}
	p, ok := principal.From(r.Context())
	if !ok {
		return unauthorized()
	}
	return s.serveAvatar(w, r, p.Sub)
}

// serveAvatar sends the JPEG this server re-encoded, never the downloaded
// bytes, and keeps it out of shared caches: it is one person's picture.
func (s *Server) serveAvatar(w http.ResponseWriter, r *http.Request, sub string) error {
	f, err := s.oidc.Avatar(r.Context(), sub)
	if errors.Is(err, fs.ErrNotExist) {
		return notFound("no avatar")
	}
	if err != nil {
		return internalErr(err)
	}
	defer func() { _ = f.Close() }()
	h := w.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Cache-Control", "private, no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
	return nil
}
