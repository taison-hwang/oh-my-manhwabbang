package oidc

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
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
	return s, endpointMeta(srv.URL + "/userinfo"), &hits
}

// B3: the access token goes only to a userinfo endpoint on the issuer's origin.
func TestUserinfo_offOriginIsNotCalled(t *testing.T) {
	s, m, hits := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"sub":"sub-a"}`)) })
	for _, ep := range []string{
		"", "https://evil.example/userinfo", strings.Replace(m.userinfoURL(), "http://", "https://", 1),
		strings.Replace(m.userinfoURL(), "http://", "http://user@", 1),
	} {
		if _, err := s.userinfo(context.Background(), endpointMeta(ep), "sub-a", "tok"); err == nil {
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

// A discovery field only collection reads must not break a login when its
// type is wrong: the default server never asks for userinfo.
func TestMetadata_badUserinfoEndpointIsIgnored(t *testing.T) {
	var m metadata
	if err := json.Unmarshal([]byte(`{"issuer":"https://a.test","userinfo_endpoint":["https://a.test/u"]}`), &m); err != nil {
		t.Fatalf("a wrongly typed userinfo_endpoint failed the whole document: %v", err)
	}
	if m.Issuer != "https://a.test" || m.userinfoURL() != "" {
		t.Fatalf("issuer %q, userinfo %q", m.Issuer, m.userinfoURL())
	}
	if err := json.Unmarshal([]byte(`{"userinfo_endpoint":"https://a.test/u"}`), &m); err != nil || m.userinfoURL() != "https://a.test/u" {
		t.Fatalf("a string endpoint: %q, %v", m.userinfoURL(), err)
	}
}

func TestUserinfo_pictureWithUnicodeControlIsDropped(t *testing.T) {
	for _, pic := range []string{"https://x.example/a\u0085b", "https://x.example/a\u200eb", "https://x.example/ä"} {
		s, m, _ := userinfoService(t, func(w http.ResponseWriter, _ *http.Request) {
			b, _ := json.Marshal(map[string]any{"sub": "sub-a", "picture": pic})
			_, _ = w.Write(b)
		})
		if c, err := s.userinfo(context.Background(), m, "sub-a", "tok"); err != nil || c.Picture != "" {
			t.Errorf("%q kept as %q (err %v)", pic, c.Picture, err)
		}
	}
}

// D14: a login that changes the picture while the previous one is still
// downloading ends with the new picture stored, without a third login.
func TestProfiles_pictureChangedDuringDownload(t *testing.T) {
	release := make(chan struct{})
	var started sync.Once
	hit := make(chan struct{})
	png := pngBytes(t, 8, 8)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/old" {
			started.Do(func() { close(hit) })
			<-release
		}
		_, _ = w.Write(png)
	}))
	defer srv.Close()
	now := time.Unix(1_800_000_000, 0)
	s, err := New(context.Background(), Config{
		Issuer: srv.URL, ClientID: "c", Audience: "a", RedirectURL: "http://127.0.0.1:1/api/auth/oidc/callback",
		AllowedSubs: []string{"sub-a"}, SessionTTL: time.Hour, DBPath: filepath.Join(t.TempDir(), "auth.db"),
		Now: func() time.Time { return now }, Scopes: []string{"openid", "profile"},
		PictureHosts: []string{"127.0.0.1"}, AvatarDir: filepath.Join(t.TempDir(), "avatars"),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	ctx := context.Background()
	if err := s.profiles.put(ctx, "sub-a", userinfoClaims{Sub: "sub-a", Picture: srv.URL + "/old"}); err != nil {
		t.Fatal(err)
	}
	<-hit
	if err := s.profiles.put(ctx, "sub-a", userinfoClaims{Sub: "sub-a", Picture: srv.URL + "/new"}); err != nil {
		t.Fatal(err)
	}
	close(release)
	deadline := time.Now().Add(5 * time.Second)
	for {
		var source string
		_ = s.profiles.db.QueryRow(`SELECT avatar_source FROM user_profiles WHERE user_sub = 'sub-a'`).Scan(&source)
		if source == srv.URL+"/new" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("avatar_source = %q after the first download finished, want the new picture", source)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if _, err := os.Stat(s.profiles.avatarPath("sub-a")); err != nil {
		t.Fatal(err)
	}
}

func endpointMeta(u string) *metadata {
	b, _ := json.Marshal(u)
	return &metadata{UserinfoEndpoint: b}
}
