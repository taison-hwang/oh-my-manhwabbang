package httpapi

import (
	"strings"
	"testing"

	"shelf/internal/auth/oidc/oidctest"
)

// MB-6 (user 2026-11-28): the self row tells "collected, but nothing for this
// account" from "nothing collected" by AuthStatus.profiles_collected, which a
// server that collects nothing never sends.

func TestStatusCollected_onlyWithCollectionAndSession(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Email: markEmail, Name: markName}})
	if body := e.get("/api/auth/status").Body.String(); strings.Contains(body, "profiles_collected") {
		t.Fatalf("status without a session names profiles_collected: %s", body)
	}
	for _, sub := range []string{subAdmin, subReader} {
		b := newBrowser()
		f.login(e, b, sub)
		body := b.get(e, "/api/auth/status").Body.String()
		if !strings.HasSuffix(body, `,"profiles_collected":true}`) {
			t.Errorf("%s: status = %s, want profiles_collected true last", sub, body)
		}
	}
}

func TestStatusCollected_emailScopeAloneCounts(t *testing.T) {
	f := newOIDCFixture(t)
	f.scopes = []string{"openid", "email"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.RegisteredScopes = []string{"openid", "offline_access", "email"}
	})
	e := newEnv(t, withStatic(), withOIDC(f))
	b := newBrowser()
	f.login(e, b, subReader)
	if body := b.get(e, "/api/auth/status").Body.String(); !strings.Contains(body, `"profiles_collected":true`) {
		t.Fatalf("email scope alone: status = %s", body)
	}
}

func TestStatusCollected_offIsTheBodyBefore(t *testing.T) {
	e, f := newOIDCEnv(t)
	b := newBrowser()
	f.login(e, b, subAdmin)
	got := strings.TrimSpace(b.get(e, "/api/auth/status").Body.String())
	want := `{"auth_required":true,"authenticated":true,"mode":"oidc","end_session_available":true,"user":{"sub":"` +
		subAdmin + `","is_admin":true}}`
	if got != want {
		t.Fatalf("collection off: status = %s\nwant %s", got, want)
	}
}
