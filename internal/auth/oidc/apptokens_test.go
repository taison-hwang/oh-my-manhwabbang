package oidc

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func mustToken(t *testing.T, s *Service, sub, name string) (AppToken, string) {
	t.Helper()
	tok, value, err := s.CreateAppToken(t.Context(), sub, name)
	if err != nil {
		t.Fatal(err)
	}
	return tok, value
}

func tokenRequest(value string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/opds/v1.2/catalog", nil)
	r.SetBasicAuth("anyone", value)
	return r
}

func tokenOwner(t *testing.T, s *Service, value string) string {
	t.Helper()
	sub, err := s.AppTokenUser(tokenRequest(value))
	if err != nil {
		t.Fatal(err)
	}
	return sub
}

func TestAppToken_isARandom256BitValueKeptOnlyAsItsHash(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	s := newTestService(t, &now)
	defer func() { _ = s.Close() }()
	_, a := mustToken(t, s, "sub-a", "침실 리더")
	_, b := mustToken(t, s, "sub-a", "침실 리더")
	if raw, err := base64.RawURLEncoding.DecodeString(a); err != nil || len(raw) != 32 || a == b {
		t.Errorf("values %q and %q: want two different 32-byte values (%v)", a, b, err)
	}
	if got := tokenOwner(t, s, a); got != "sub-a" {
		t.Errorf("the value belongs to %q", got)
	}
	var stored string
	if err := s.store.db.QueryRow(`SELECT token_hash FROM app_tokens ORDER BY id LIMIT 1`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if sum := sha256.Sum256([]byte(a)); stored != hex.EncodeToString(sum[:]) {
		t.Errorf("stored %q is not the sha256 of the value", stored)
	}
	file, err := os.ReadFile(s.cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(file, []byte(a)) || !bytes.Contains(file, []byte(stored)) {
		t.Error("auth.db holds the value, or not its hash")
	}
	if got := tokenOwner(t, s, stored); got != "" {
		t.Error("the stored hash opens the catalogue")
	}
}

func TestAppToken_isCheckedAgainstTheAllowListOnEveryUse(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	s := newTestService(t, &now)
	defer func() { _ = s.Close() }()
	_, value := mustToken(t, s, "sub-a", "x")
	now = now.Add(5 * 365 * 24 * time.Hour)
	if tokenOwner(t, s, value) != "sub-a" {
		t.Error("the token expired")
	}
	s.cfg.AllowedSubs = nil
	if tokenOwner(t, s, value) != "" {
		t.Error("a sub taken off the configured list still gets in")
	}
	s.cfg.AllowedSubs = []string{"sub-a"}
	if tokenOwner(t, s, value) != "sub-a" {
		t.Error("leaving the configured list deleted the token; it must only be shut out")
	}
	for name, r := range map[string]*http.Request{
		"no credentials": httptest.NewRequest(http.MethodGet, "/", nil),
		"empty password": tokenRequest(""),
		"wrong value":    tokenRequest(value + "x"),
	} {
		if sub, err := s.AppTokenUser(r); sub != "" || err != nil {
			t.Errorf("%s = %q, %v", name, sub, err)
		}
	}
	bearer := httptest.NewRequest(http.MethodGet, "/", nil)
	bearer.Header.Set("Authorization", "Bearer "+value)
	if sub, _ := s.AppTokenUser(bearer); sub != "" {
		t.Error("the value works as a Bearer token")
	}
}

func TestAppToken_ownersSeeAndDeleteOnlyTheirOwn(t *testing.T) {
	ctx := t.Context()
	now := time.Unix(1_800_000_000, 0)
	s := newTestService(t, &now)
	defer func() { _ = s.Close() }()
	s.cfg.AllowedSubs = []string{"sub-a", "sub-b"}
	first, _ := mustToken(t, s, "sub-a", "first")
	now = now.Add(time.Minute)
	second, secondValue := mustToken(t, s, "sub-a", "second")
	other, otherValue := mustToken(t, s, "sub-b", "other")

	got, err := s.AppTokens(ctx, "sub-a")
	if err != nil || !slices.Equal(got, []AppToken{second, first}) {
		t.Errorf("sub-a's list = %v, %v; want its two, newest first", got, err)
	}
	if err := s.RevokeAppToken(ctx, "sub-a", other.ID); !errors.Is(err, ErrNoAppToken) {
		t.Errorf("revoking another's token = %v", err)
	}
	if tokenOwner(t, s, otherValue) != "sub-b" {
		t.Error("another's revoke took the token away")
	}
	if err := s.RevokeAppToken(ctx, "sub-a", second.ID); err != nil {
		t.Fatal(err)
	}
	if tokenOwner(t, s, secondValue) != "" {
		t.Error("a revoked token still works")
	}
	if err := s.RevokeAppToken(ctx, "sub-a", second.ID); !errors.Is(err, ErrNoAppToken) {
		t.Errorf("revoking twice = %v", err)
	}
}

func TestAppToken_tenPerUserEvenWhenCreatedTogether(t *testing.T) {
	ctx := t.Context()
	now := time.Unix(1_800_000_000, 0)
	s := newTestService(t, &now)
	defer func() { _ = s.Close() }()
	var made, full atomic.Int32
	var wg sync.WaitGroup
	for range 40 {
		wg.Go(func() {
			switch _, _, err := s.CreateAppToken(ctx, "sub-a", "x"); {
			case err == nil:
				made.Add(1)
			case errors.Is(err, ErrAppTokenLimit):
				full.Add(1)
			default:
				t.Error(err)
			}
		})
	}
	wg.Wait()
	mustToken(t, s, "sub-b", "another user's own ten")
	list, err := s.AppTokens(ctx, "sub-a")
	if err != nil || made.Load() != MaxAppTokens || len(list) != MaxAppTokens || full.Load() != 40-MaxAppTokens {
		t.Fatalf("%d made, %d refused, %d stored, %v", made.Load(), full.Load(), len(list), err)
	}
	if err := s.RevokeAppToken(ctx, "sub-a", list[0].ID); err != nil {
		t.Fatal(err)
	}
	last, _ := mustToken(t, s, "sub-a", "in the freed place")
	if err := s.RevokeAppToken(ctx, "sub-a", last.ID); err != nil {
		t.Fatal(err)
	}
	if again, _ := mustToken(t, s, "sub-a", "again"); again.ID <= last.ID {
		t.Errorf("id %d was used before; a stale revoke would delete this token", again.ID)
	}
}

func TestAppToken_removalDropsThemAll(t *testing.T) {
	ctx := t.Context()
	now := time.Unix(1_800_000_000, 0)
	s := newTestService(t, &now)
	defer func() { _ = s.Close() }()
	s.cfg.AllowedSubs = []string{"sub-a", "sub-b"}
	_, a := mustToken(t, s, "sub-a", "x")
	_, b := mustToken(t, s, "sub-b", "x")
	if err := s.DropAppTokens(ctx, "sub-a"); err != nil {
		t.Fatal(err)
	}
	if tokenOwner(t, s, a) != "" || tokenOwner(t, s, b) != "sub-b" {
		t.Error("want sub-a's tokens gone and sub-b's kept")
	}

	_, old := mustToken(t, s, "sub-a", "before the removal")
	removedAt := now.Add(time.Minute).Unix()
	now = now.Add(time.Minute)
	_, fresh := mustToken(t, s, "sub-a", "after being added again")
	if err := s.DropAppTokensBefore(ctx, map[string]int64{"sub-a": removedAt}); err != nil {
		t.Fatal(err)
	}
	if tokenOwner(t, s, old) != "" || tokenOwner(t, s, fresh) != "sub-a" || tokenOwner(t, s, b) != "sub-b" {
		t.Error("want only sub-a's token from before the removal gone")
	}
}

// An auth.db from before app tokens gains the table and keeps everything else.
func TestAppToken_tableIsAddedToAnExistingAuthDB(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "auth.db")
	s := openSignupService(t, path, true, []string{"openid", "email"})
	now := s.now()
	if err := s.store.insert(ctx, sessionRow{idHash: "h", sub: "sub-a", uniSID: "u", idToken: "t",
		createdAt: now, lastSeenAt: now, expiresAt: now.Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	if err := s.profiles.put(ctx, "sub-a", userinfoClaims{Sub: "sub-a", Email: "a@example.test"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Signups().Submit(ctx, "applicant", []string{"sub-a"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.store.db.Exec(`DROP TABLE app_tokens`); err != nil {
		t.Fatal(err)
	}
	_ = s.Close()

	s = openSignupService(t, path, true, []string{"openid", "email"})
	defer func() { _ = s.Close() }()
	for _, table := range []string{"oidc_sessions", "user_profiles", "signup_requests", "notifications"} {
		if n := rowsOf(t, s.store.db, table); n != 1 {
			t.Errorf("%s has %d rows, want the 1 it had", table, n)
		}
	}
	var v string
	if err := s.store.db.QueryRow(`SELECT value FROM meta WHERE key = 'schema_version'`).Scan(&v); err != nil || v != "1" {
		t.Errorf("schema_version = %q (%v), want 1", v, err)
	}
	mustToken(t, s, "sub-a", "x")
}
