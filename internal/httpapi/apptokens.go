package httpapi

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"shelf/internal/auth/oidc"
)

// The bodies of amendment A-27 (ruling E-76). arch §7.12 is normative.

type AppTokenEntry struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"created_at"`
}

type AppTokensResponse struct {
	Tokens []AppTokenEntry `json:"tokens"`
}

// AppTokenCreated is the only response that carries a token's value.
type AppTokenCreated struct {
	AppTokenEntry
	Token string `json:"token"`
}

type appTokenCreateBody struct {
	Name string `json:"name"`
}

const maxAppTokenName = 40

func toAppTokenEntry(t oidc.AppToken) AppTokenEntry {
	return AppTokenEntry{ID: t.ID, Name: t.Name, CreatedAt: t.CreatedAt.Unix()}
}

// appTokensOn wraps every A-27 route. The routes stand on every server, so
// that one with the catalogue off can say so.
func (s *Server) appTokensOn(fn handlerFunc) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		if s.oidc == nil {
			return notFound("no such endpoint: %s", r.URL.Path)
		}
		if !s.cfg.OPDS.Enabled {
			return notFound("the OPDS catalogue is not enabled on this server").withDetail("reason", "opds_disabled")
		}
		return fn(w, r)
	}
}

func (s *Server) handleListAppTokens(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	tokens, err := s.oidc.AppTokens(r.Context(), me)
	if err != nil {
		return internalErr(err)
	}
	out := AppTokensResponse{Tokens: make([]AppTokenEntry, 0, len(tokens))}
	for _, t := range tokens {
		out.Tokens = append(out.Tokens, toAppTokenEntry(t))
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) handleCreateAppToken(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	var body appTokenCreateBody
	if err := decodeJSON(w, r, maxJSONBody, &body); err != nil {
		return err
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || utf8.RuneCountInString(name) > maxAppTokenName {
		return badParam("name", "name must be 1-%d characters", maxAppTokenName)
	}
	// The removal of a member holds the same lock, so a create that was already
	// past the session check cannot leave a token behind it.
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	if !s.oidc.Allowed(r.Context(), me) {
		return forbidden("not_allowed", "this account is not allowed on this server")
	}
	t, value, err := s.oidc.CreateAppToken(r.Context(), me, name)
	switch {
	case errors.Is(err, oidc.ErrAppTokenLimit):
		return conflict("you already have %d app tokens; delete one first", oidc.MaxAppTokens).withDetail("reason", "token_limit")
	case err != nil:
		return internalErr(err)
	}
	s.log.Info("app token created", "sub", me, "id", t.ID)
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusCreated, AppTokenCreated{AppTokenEntry: toAppTokenEntry(t), Token: value})
	return nil
}

func (s *Server) handleRevokeAppToken(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return badParam("id", "id must be the id of one of your app tokens")
	}
	switch err := s.oidc.RevokeAppToken(r.Context(), me, id); {
	case errors.Is(err, oidc.ErrNoAppToken):
		return notFound("no such app token")
	case err != nil:
		return internalErr(err)
	}
	s.log.Info("app token revoked", "sub", me, "id", id)
	noContent(w)
	return nil
}
