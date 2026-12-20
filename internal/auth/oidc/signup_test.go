package oidc

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"shelf/internal/auth/signup"
)

func openSignupService(t *testing.T, dbPath string, signup bool, scopes []string) *Service {
	t.Helper()
	return openSignupServiceAt(t, dbPath, signup, scopes, time.Unix(1_800_000_000, 0))
}

func openSignupServiceAt(t *testing.T, dbPath string, signup bool, scopes []string, now time.Time) *Service {
	t.Helper()
	s, err := New(context.Background(), Config{
		Issuer: "https://auth.example.test", ClientID: "zip-viewer", Audience: "https://library.example.test/api",
		RedirectURL: "https://library.example.test/api/auth/oidc/callback",
		AllowedSubs: []string{"sub-a"}, SessionTTL: 12 * time.Hour, DBPath: dbPath,
		Scopes: scopes, AvatarDir: filepath.Join(t.TempDir(), "avatars"), SignupRequests: signup, SignupMembers: noMembers{},
		Now: func() time.Time { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func tablesOf(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatal(err)
		}
		out = append(out, n)
	}
	return out
}

func rowsOf(t *testing.T, db *sql.DB, table string) int {
	t.Helper()
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM ` + table).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// authSchema and app_tokens (A-27), plus user_profiles when a profile
// scope is on (E-80).
var (
	tablesBefore        = []string{"app_tokens", "meta", "oidc_sessions", "sqlite_sequence"}
	tablesBeforeProfile = []string{"app_tokens", "meta", "oidc_sessions", "sqlite_sequence", "user_profiles"}
)

func TestSignupSwitch_offLeavesAuthDBAsBefore(t *testing.T) {
	for _, scopes := range [][]string{nil, {"openid", "email"}} {
		s := openSignupService(t, filepath.Join(t.TempDir(), "auth.db"), false, scopes)
		want := tablesBefore
		if scopes != nil {
			want = tablesBeforeProfile
		}
		if got := tablesOf(t, s.store.db); !slices.Equal(got, want) {
			t.Errorf("scopes %v: tables with signup off = %v, want %v", scopes, got, want)
		}
		if s.Signups() != nil {
			t.Error("Signups() is not nil with the switch off")
		}
		_ = s.Close()
	}
}

func TestSignupSwitch_onKeepsExistingRowsAndOffOnKeepsItsOwn(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "auth.db")
	scopes := []string{"openid", "email"}

	s := openSignupService(t, path, false, scopes)
	now := s.now()
	if err := s.store.insert(ctx, sessionRow{idHash: "h", sub: "sub-a", uniSID: "u", idToken: "t",
		createdAt: now, lastSeenAt: now, expiresAt: now.Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	if err := s.profiles.put(ctx, "sub-a", userinfoClaims{Sub: "sub-a", Email: "a@example.test"}); err != nil {
		t.Fatal(err)
	}
	_ = s.Close()

	s = openSignupService(t, path, true, scopes)
	got := tablesOf(t, s.store.db)
	for _, want := range []string{"meta", "oidc_sessions", "user_profiles", "signup_requests", "notifications"} {
		if !slices.Contains(got, want) {
			t.Fatalf("tables with signup on = %v, missing %s", got, want)
		}
	}
	if rowsOf(t, s.store.db, "oidc_sessions") != 1 || rowsOf(t, s.store.db, "user_profiles") != 1 {
		t.Fatal("turning signup on changed the existing session or profile rows")
	}
	var v string
	if err := s.store.db.QueryRow(`SELECT value FROM meta WHERE key = 'schema_version'`).Scan(&v); err != nil || v != "1" {
		t.Fatalf("schema_version = %q (%v), want 1", v, err)
	}
	if _, _, err := s.Signups().Submit(ctx, "applicant", []string{"sub-a"}); err != nil {
		t.Fatal(err)
	}
	_ = s.Close()

	s = openSignupService(t, path, false, scopes)
	if rowsOf(t, s.store.db, "signup_requests") != 1 {
		t.Fatal("opening with the switch off dropped the signup rows")
	}
	_ = s.Close()

	s = openSignupService(t, path, true, scopes)
	defer func() { _ = s.Close() }()
	if _, ok, err := s.Signups().Get(ctx, "applicant"); err != nil || !ok {
		t.Fatalf("after off and on again the request is gone (%v)", err)
	}
	if ns, _, err := s.Signups().Notifications(ctx, "sub-a"); err != nil || len(ns) != 1 {
		t.Fatalf("after off and on again the notification is gone: %v %v", ns, err)
	}
}

func TestSignupSwitch_startupSweepExpiresPendingRequests(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "auth.db")
	start := time.Unix(1_800_000_000, 0)
	s := openSignupServiceAt(t, path, true, nil, start)
	if _, _, err := s.Signups().Submit(ctx, "applicant", []string{"sub-a"}); err != nil {
		t.Fatal(err)
	}
	_ = s.Close()
	s = openSignupServiceAt(t, path, true, nil, start.Add(31*24*time.Hour))
	defer func() { _ = s.Close() }()
	if _, ok, err := s.Signups().Get(ctx, "applicant"); err != nil || ok {
		t.Fatalf("a 31-day-old pending request survived the service's sweep (ok=%v, %v)", ok, err)
	}
}

type noMembers struct{}

func (noMembers) AdminSubs(context.Context) ([]string, error) { return nil, nil }
func (noMembers) AddedAfterRejection(context.Context, string, string) (bool, error) {
	return false, nil
}

// E-81 §7 / SG-16: the daily sweep deletes the profile and avatar of an
// applicant whose request expired and of a rejected one who is not a member,
// and keeps a member's and a pending applicant's.
func TestSignupSweep_dropsExpiredAndRejectedApplicantProfiles(t *testing.T) {
	ctx := context.Background()
	now := time.Unix(1_800_000_000, 0)
	s, err := New(ctx, Config{
		Issuer: "https://auth.example.test", ClientID: "zip-viewer", Audience: "https://library.example.test/api",
		RedirectURL: "https://library.example.test/api/auth/oidc/callback",
		AllowedSubs: []string{"sub-a", "sub-rejected-member"}, SessionTTL: 12 * time.Hour,
		DBPath: filepath.Join(t.TempDir(), "auth.db"), Scopes: []string{"openid", "email", "profile"},
		AvatarDir: filepath.Join(t.TempDir(), "avatars"), SignupRequests: true, SignupMembers: noMembers{},
		Now: func() time.Time { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	subs := []string{"sub-a", "sub-expired", "sub-rejected", "sub-rejected-member", "sub-young"}
	for _, sub := range subs {
		if err := s.profiles.put(ctx, sub, userinfoClaims{Sub: sub, Email: sub + "@example.test"}); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(s.profiles.dir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(s.profiles.avatarPath(sub), []byte("jpeg"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for _, sub := range []string{"sub-expired", "sub-rejected", "sub-rejected-member"} {
		if _, _, err := s.signups.Submit(ctx, sub, nil); err != nil {
			t.Fatal(err)
		}
	}
	for _, sub := range []string{"sub-rejected", "sub-rejected-member"} {
		if _, err := s.signups.Reject(ctx, sub, "sub-a"); err != nil {
			t.Fatal(err)
		}
	}
	now = now.Add(signup.PendingTTL - time.Hour)
	if _, _, err := s.signups.Submit(ctx, "sub-young", nil); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Hour)
	s.sweepDaily(ctx)
	for _, sub := range subs {
		_, has, err := s.profiles.get(ctx, sub)
		if err != nil {
			t.Fatal(err)
		}
		_, ferr := os.Stat(s.profiles.avatarPath(sub))
		want := sub == "sub-a" || sub == "sub-rejected-member" || sub == "sub-young"
		if has != want || (ferr == nil) != want {
			t.Errorf("%s: profile kept %t, avatar kept %t; want %t", sub, has, ferr == nil, want)
		}
	}
}

type addedMembers map[string]bool

func (addedMembers) AdminSubs(context.Context) ([]string, error) { return nil, nil }
func (a addedMembers) AddedAfterRejection(_ context.Context, sub, _ string) (bool, error) {
	return a[sub], nil
}

func newSweepService(t *testing.T, members SignupMembers, now *time.Time) *Service {
	t.Helper()
	s, err := New(context.Background(), Config{
		Issuer: "https://auth.example.test", ClientID: "zip-viewer", Audience: "https://library.example.test/api",
		RedirectURL: "https://library.example.test/api/auth/oidc/callback",
		AllowedSubs: []string{"sub-a"}, SessionTTL: 12 * time.Hour,
		DBPath: filepath.Join(t.TempDir(), "auth.db"), Scopes: []string{"openid", "email", "profile"},
		AvatarDir: filepath.Join(t.TempDir(), "avatars"), SignupRequests: true, SignupMembers: members,
		Now: func() time.Time { return *now },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func storeProfile(t *testing.T, s *Service, sub string) {
	t.Helper()
	if err := s.profiles.put(context.Background(), sub, userinfoClaims{Sub: sub, Email: sub + "@example.test"}); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(s.profiles.dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(s.profiles.avatarPath(sub), []byte("jpeg"), 0o600); err != nil {
		t.Fatal(err)
	}
}

// Independent check of 6642182, defect 2: a rejected sub later added as a
// member and removed again keeps the profile it got as a member (E-80 §2.7).
func TestSignupSweep_keepsTheProfileOfAMemberAddedAfterRejection(t *testing.T) {
	ctx := context.Background()
	now := time.Unix(1_800_000_000, 0)
	s := newSweepService(t, addedMembers{"sub-added-later": true}, &now)
	for _, sub := range []string{"sub-added-later", "sub-rejected"} {
		if _, _, err := s.signups.Submit(ctx, sub, nil); err != nil {
			t.Fatal(err)
		}
		if _, err := s.signups.Reject(ctx, sub, "sub-a"); err != nil {
			t.Fatal(err)
		}
		storeProfile(t, s, sub)
	}
	s.sweepDaily(ctx)
	for sub, want := range map[string]bool{"sub-added-later": true, "sub-rejected": false} {
		if _, has, _ := s.profiles.get(ctx, sub); has != want {
			t.Errorf("%s profile kept = %t, want %t", sub, has, want)
		}
	}
}

// Independent check of 6642182, defect 1: an avatar whose row is gone (its
// delete failed after the row went) is removed by the next sweep; a file in
// use and a download in progress are not.
func TestSignupSweep_removesAvatarsWithoutAProfileRow(t *testing.T) {
	ctx := context.Background()
	now := time.Unix(1_800_000_000, 0)
	s := newSweepService(t, noMembers{}, &now)
	storeProfile(t, s, "sub-kept")
	storeProfile(t, s, "sub-withdrawn")
	if _, err := s.profiles.db.ExecContext(ctx, `DELETE FROM user_profiles WHERE user_sub = 'sub-withdrawn'`); err != nil {
		t.Fatal(err)
	}
	tmp := filepath.Join(s.profiles.dir, ".avatar-123")
	if err := os.WriteFile(tmp, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	s.sweepDaily(ctx)
	for path, want := range map[string]bool{s.profiles.avatarPath("sub-kept"): true, s.profiles.avatarPath("sub-withdrawn"): false, tmp: true} {
		if _, err := os.Stat(path); (err == nil) != want {
			t.Errorf("%s kept = %t, want %t", filepath.Base(path), err == nil, want)
		}
	}
}
