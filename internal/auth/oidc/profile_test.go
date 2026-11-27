package oidc

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func userinfoService(t *testing.T, h http.HandlerFunc) (*Service, *metadata, *atomic.Int32) {
	t.Helper()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	now := time.Unix(1_800_000_000, 0)
	s := newTestService(t, &now)
	t.Cleanup(func() { _ = s.Close() })
	s.issuerOrigin = srv.URL
	return s, &metadata{UserinfoEndpoint: srv.URL + "/userinfo"}, &hits
}

// B3: the access token goes only to a userinfo endpoint on the issuer's origin.
func TestUserinfo_offOriginIsNotCalled(t *testing.T) {
	s, m, hits := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"sub":"sub-a"}`)) })
	for _, ep := range []string{
		"", "https://evil.example/userinfo", strings.Replace(m.UserinfoEndpoint, "http://", "https://", 1),
		strings.Replace(m.UserinfoEndpoint, "http://", "http://user@", 1),
	} {
		if _, err := s.userinfo(context.Background(), &metadata{UserinfoEndpoint: ep}, "sub-a", "tok"); err == nil {
			t.Errorf("%q was accepted", ep)
		}
	}
	_, other, otherHits := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"sub":"sub-a"}`)) })
	if _, err := s.userinfo(context.Background(), other, "sub-a", "tok"); err == nil {
		t.Error("a live endpoint on another port of the same host was accepted")
	}
	if hits.Load() != 0 || otherHits.Load() != 0 {
		t.Fatalf("an off-origin endpoint was called %d+%d times", hits.Load(), otherHits.Load())
	}
	var auth string
	s2, m2, _ := userinfoService(t, func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"sub":"sub-a"}`))
	})
	if _, err := s2.userinfo(context.Background(), m2, "sub-a", "tok-1"); err != nil || auth != "Bearer tok-1" {
		t.Fatalf("same origin: err %v, Authorization %q", err, auth)
	}
}

func TestUserinfo_slowAnswerTimesOut(t *testing.T) {
	block := make(chan struct{})
	s, m, _ := userinfoService(t, func(http.ResponseWriter, *http.Request) { <-block })
	defer close(block)
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	if _, err := s.userinfo(ctx, m, "sub-a", "tok"); err == nil {
		t.Fatal("a stalled userinfo succeeded")
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("userinfo did not give up with its context")
	}
	if userinfoTimeout > 10*time.Second {
		t.Fatalf("userinfoTimeout = %s", userinfoTimeout)
	}
}

// B4: only the four fields are read, cleaned and capped.
func TestUserinfo_valuesAreCleaned(t *testing.T) {
	long := strings.Repeat("가", 200)
	s, m, _ := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"sub":"sub-a","email":"a\u0000b@example.test","email_verified":true,` +
			`"name":" Ev\u202eil\u0007 ` + long + `","picture":"https://x.example/p q","roles":["admin"],"amr":["fed"]}`))
	})
	c, err := s.userinfo(context.Background(), m, "sub-a", "tok")
	if err != nil {
		t.Fatal(err)
	}
	if c.Email != "ab@example.test" || !c.EmailVerified {
		t.Errorf("email = %q verified %v", c.Email, c.EmailVerified)
	}
	if strings.ContainsAny(c.Name, "\u202e\u0007") || len(c.Name) > maxNameBytes || !strings.HasPrefix(c.Name, "Evil 가") {
		t.Errorf("name = %q (%d bytes)", c.Name, len(c.Name))
	}
	if c.Picture != "" {
		t.Errorf("a picture URL with a space was kept: %q", c.Picture)
	}
	s2, m2, _ := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"sub":"sub-a","email":"` + strings.Repeat("a", 250) + `@x.test","email_verified":true}`))
	})
	if c, err := s2.userinfo(context.Background(), m2, "sub-a", "tok"); err != nil || c.Email != "" || c.EmailVerified {
		t.Errorf("an over-long email: %q verified %v err %v, want dropped", c.Email, c.EmailVerified, err)
	}
}

// B4: a valid answer padded past the cap is refused, not read up to the cap.
func TestUserinfo_sizeCap(t *testing.T) {
	s, m, _ := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"sub":"sub-a","name":"n"}` + strings.Repeat(" ", userinfoMaxBody)))
	})
	if _, err := s.userinfo(context.Background(), m, "sub-a", "tok"); err == nil {
		t.Fatal("an answer over the size cap was accepted")
	}
}
