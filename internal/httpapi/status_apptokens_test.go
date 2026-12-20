package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

// OP-7: the app draws the token screen by AuthStatus.app_tokens, which no
// other server and no visitor without a session ever sees.
func TestStatusAppTokens_onlyWithASessionOnAServerThatHasThem(t *testing.T) {
	status := func(e *env, b *browser) string {
		if b == nil {
			return e.get("/api/auth/status").Body.String()
		}
		return b.get(e, "/api/auth/status").Body.String()
	}
	e, f := newOIDCEnv(t, withOPDS())
	if body := status(e, nil); strings.Contains(body, "app_tokens") {
		t.Errorf("without a session: %s", body)
	}
	for _, sub := range []string{subReader, subAdmin} {
		if body := status(e, signedIn(t, e, f, sub)); !strings.Contains(body, `"app_tokens":true`) {
			t.Errorf("%s: %s", sub, body)
		}
	}

	off, g := newOIDCEnv(t)
	if body := status(off, signedIn(t, off, g, subReader)); strings.Contains(body, "app_tokens") {
		t.Errorf("with the catalogue off: %s", body)
	}
	if body := status(newEnv(t, withOPDS()), nil); strings.Contains(body, "app_tokens") {
		t.Errorf("without authentication: %s", body)
	}
	pw := newEnv(t, withOPDS(), withPassword("pw"))
	if w := pw.get("/api/auth/status"); w.Code != http.StatusOK || strings.Contains(w.Body.String(), "app_tokens") {
		t.Errorf("password mode: %s", w.Body)
	}
}
