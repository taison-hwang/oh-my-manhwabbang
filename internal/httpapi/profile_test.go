package httpapi

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"image/jpeg"
	"log/slog"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"shelf/internal/auth/oidc/oidctest"
)

// Ruling E-80: the display profile. Markers make leaks greppable.
const (
	markEmail = "mark-mail-7Q2@example.test"
	markName  = "MARKNAME-K9 표시이름"
)

type lockedBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}
func (l *lockedBuf) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// profileEnv collects email and profile, and may download from the fake's
// own loopback origin (the E-74 §2.19 exception E-80 §2.6 ties itself to).
func profileEnv(t *testing.T, profiles map[string]oidctest.UserProfile, opts ...envOption) (*env, *oidcFixture, *lockedBuf) {
	t.Helper()
	f := newOIDCFixture(t)
	f.scopes = []string{"openid", "email", "profile"}
	f.pictureHosts = []string{"127.0.0.1"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.RegisteredScopes = []string{"openid", "offline_access", "email", "profile"}
		s.Profiles = profiles
	})
	var logs lockedBuf
	l := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	e := newEnv(t, append([]envOption{withStatic(), withOIDC(f), withLogger(l)}, opts...)...)
	return e, f, &logs
}

func decode[T any](t *testing.T, w interface{ Body() []byte }) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(w.Body(), &v); err != nil {
		t.Fatalf("decoding %s: %v", w.Body(), err)
	}
	return v
}

type rec struct{ b []byte }

func (r rec) Body() []byte { return r.b }

func statusUser(t *testing.T, e *env, b *browser) map[string]any {
	t.Helper()
	w := b.get(e, "/api/auth/status")
	st := decode[map[string]any](t, rec{w.Body.Bytes()})
	u, _ := st["user"].(map[string]any)
	return u
}

func membersBySub(t *testing.T, e *env, b *browser) map[string]map[string]any {
	t.Helper()
	w := b.get(e, "/api/members")
	if w.Code != http.StatusOK {
		t.Fatalf("members = %d: %s", w.Code, w.Body.String())
	}
	var out struct {
		Members []map[string]any `json:"members"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	m := map[string]map[string]any{}
	for _, row := range out.Members {
		m[row["sub"].(string)] = row
	}
	return m
}

// waitAvatar polls until the background download has settled one way.
func waitAvatar(t *testing.T, e *env, b *browser, want bool) map[string]any {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		u := statusUser(t, e, b)
		if _, has := u["avatar_url"]; has == want || time.Now().After(deadline) {
			return u
		}
		time.Sleep(20 * time.Millisecond)
	}
}

var profileFields = []string{"email", "email_verified", "name", "avatar_url", "login_provider", "profile_updated_at"}

// A2: with the keys absent nothing changes: openid alone, no userinfo, no
// table, no new fields, and the avatar routes are 404.
func TestProfile_offByDefaultChangesNothing(t *testing.T) {
	e, f := newOIDCEnv(t)
	b := newBrowser()
	loc := f.start(e, b, "")
	if got := f.prov.AuthorizeQuery(t, loc).Get("scope"); got != "openid" {
		t.Fatalf("scope = %q, want openid", got)
	}
	b2 := newBrowser()
	f.login(e, b2, subAdmin)
	if slices.ContainsFunc(f.prov.Requests(), func(p string) bool { return p == "/userinfo" || strings.HasPrefix(p, "/pictures/") }) {
		t.Fatalf("the default server called userinfo or a picture: %q", f.prov.Requests())
	}
	if w := b2.get(e, "/api/auth/status"); !strings.Contains(w.Body.String(), `"user":{"sub":"`+subAdmin+`","is_admin":true}}`) {
		t.Fatalf("status body changed: %s", w.Body.String())
	}
	for sub, row := range membersBySub(t, e, b2) {
		for _, k := range profileFields {
			if _, ok := row[k]; ok {
				t.Errorf("member %s has %s with collection off", sub, k)
			}
		}
	}
	unknown := b2.get(e, "/api/no-such-endpoint")
	for _, p := range []string{"/api/auth/avatar", "/api/members/" + subAdmin + "/avatar"} {
		w := b2.get(e, p)
		if w.Code != unknown.Code || w.Body.String() != strings.ReplaceAll(unknown.Body.String(), "/api/no-such-endpoint", p) {
			t.Errorf("%s = %d %s, want what an unknown endpoint answers", p, w.Code, w.Body.String())
		}
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Join(e.dir, "data", "auth.db")+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE name = 'user_profiles'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("user_profiles exists with collection off (n=%d, err %v)", n, err)
	}
}

// A2: password and no-auth servers have no avatar routes and no new fields.
func TestProfile_otherModesHaveNoAvatarRoutes(t *testing.T) {
	for name, e := range map[string]*env{"none": newEnv(t), "password": newEnv(t, withPassword("hunter2"))} {
		unknown := e.get("/api/no-such-endpoint")
		for _, p := range []string{"/api/auth/avatar", "/api/members/x/avatar"} {
			w := e.get(p)
			if w.Code != unknown.Code || w.Body.String() != strings.ReplaceAll(unknown.Body.String(), "/api/no-such-endpoint", p) {
				t.Errorf("%s %s = %d %s, want what an unknown endpoint answers (%d %s)", name, p, w.Code, w.Body.String(),
					unknown.Code, unknown.Body.String())
			}
		}
		if w := e.get("/api/auth/status"); strings.Contains(w.Body.String(), `"user"`) {
			t.Errorf("%s status carries a user: %s", name, w.Body.String())
		}
	}
}

func TestProfile_collectedAndServed(t *testing.T) {
	e, f, logs := profileEnv(t, map[string]oidctest.UserProfile{
		subAdmin:  {Email: markEmail, EmailVerified: true, Name: markName, Picture: "ok"},
		subReader: {Email: "reader@example.test", Name: "독자"},
	})
	if got := f.prov.AuthorizeQuery(t, f.start(e, newBrowser(), "")).Get("scope"); got != "openid email profile" {
		t.Fatalf("scope = %q", got)
	}
	admin := newBrowser()
	f.login(e, admin, subAdmin)
	u := waitAvatar(t, e, admin, true)
	if u["email"] != markEmail || u["name"] != markName || u["avatar_url"] != "/api/auth/avatar" {
		t.Fatalf("status user = %v", u)
	}
	if _, ok := u["login_provider"]; ok {
		t.Fatal("login_provider is set, but the userinfo answer has no login_provider")
	}
	reader := newBrowser()
	f.login(e, reader, subReader)
	if u := statusUser(t, e, reader); u["email"] != "reader@example.test" || u["sub"] != subReader {
		t.Fatalf("reader's status = %v", u)
	} else if _, ok := u["avatar_url"]; ok {
		t.Fatal("reader has no picture but got an avatar_url")
	}

	rows := membersBySub(t, e, admin)
	if a := rows[subAdmin]; a["email"] != markEmail || a["email_verified"] != true || a["name"] != markName ||
		a["avatar_url"] != "/api/members/"+subAdmin+"/avatar" || a["profile_updated_at"] == nil {
		t.Fatalf("admin row = %v", a)
	}
	if r := rows[subReader]; r["email_verified"] != false || r["avatar_url"] != nil {
		t.Fatalf("reader row = %v", r)
	}

	for _, tc := range []struct {
		b    *browser
		path string
		want int
	}{
		{admin, "/api/auth/avatar", 200},
		{admin, "/api/members/" + subAdmin + "/avatar", 200},
		{admin, "/api/members/" + subReader + "/avatar", 404},
		{reader, "/api/auth/avatar", 404},
		{reader, "/api/members/" + subAdmin + "/avatar", 403},
		{newBrowser(), "/api/auth/avatar", 401},
		{newBrowser(), "/api/members/" + subAdmin + "/avatar", 401},
	} {
		w := tc.b.get(e, tc.path)
		if w.Code != tc.want {
			t.Errorf("%s = %d, want %d", tc.path, w.Code, tc.want)
			continue
		}
		if tc.want != 200 {
			continue
		}
		h := w.Header()
		if h.Get("Content-Type") != "image/jpeg" || h.Get("X-Content-Type-Options") != "nosniff" ||
			h.Get("Cache-Control") != "private, no-cache" || h.Get("Content-Security-Policy") != contentSecurityPolicy {
			t.Errorf("%s headers = %v", tc.path, h)
		}
		if bytes.Equal(w.Body.Bytes(), oidctest.PNG) {
			t.Errorf("%s served the downloaded bytes", tc.path)
		}
		if _, err := jpeg.DecodeConfig(bytes.NewReader(w.Body.Bytes())); err != nil {
			t.Errorf("%s is not a jpeg: %v", tc.path, err)
		}
	}
	// The remote address goes into no response.
	for _, p := range []string{"/api/auth/status", "/api/members"} {
		if w := admin.get(e, p); strings.Contains(w.Body.String(), "/pictures/") {
			t.Errorf("%s leaks the picture URL: %s", p, w.Body.String())
		}
	}
	if strings.Contains(logs.String(), markEmail) || strings.Contains(logs.String(), markName) ||
		strings.Contains(logs.String(), "/pictures/") {
		t.Fatalf("the log carries profile values:\n%s", logs.String())
	}
}

func TestProfile_pictureFailuresKeepTheLogin(t *testing.T) {
	for _, kind := range []string{"404", "text", "big"} {
		t.Run(kind, func(t *testing.T) {
			e, f, logs := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Name: "n", Picture: kind}})
			b := newBrowser()
			if loc := f.login(e, b, subAdmin); loc != "/" {
				t.Fatalf("login went to %q", loc)
			}
			deadline := time.Now().Add(5 * time.Second)
			for !strings.Contains(logs.String(), "profile picture not stored") && time.Now().Before(deadline) {
				time.Sleep(20 * time.Millisecond)
			}
			if u := statusUser(t, e, b); u["name"] != "n" || u["avatar_url"] != nil {
				t.Fatalf("status = %v", u)
			}
			if !strings.Contains(logs.String(), "sub="+subAdmin) || strings.Contains(logs.String(), "/pictures/") {
				t.Fatalf("log = %s", logs.String())
			}
		})
	}
}

// B5: a failed userinfo keeps what was stored; a successful one with fields
// missing overwrites them with nothing.
func TestProfile_userinfoFailuresKeepTheStoredProfile(t *testing.T) {
	e, f, logs := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Email: markEmail, Name: markName}})
	f.login(e, newBrowser(), subAdmin)
	failures := map[string]http.HandlerFunc{
		"500": func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(500) },
		"other sub": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"sub":"` + subReader + `","email":"evil@example.test","name":"EVIL"}`))
		},
		"not json": func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("<html>")) },
		"big": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"sub":"` + subAdmin + `","name":"` + strings.Repeat("x", 70<<10) + `"}`))
		},
		"wrong type": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"sub":"` + subAdmin + `","email_verified":"yes","name":"EVIL"}`))
		},
	}
	for name, h := range failures {
		f.prov.Update(func(s *oidctest.Settings) { s.Userinfo = h })
		b := newBrowser()
		if loc := f.login(e, b, subAdmin); loc != "/" {
			t.Fatalf("%s: login went to %q", name, loc)
		}
		if u := statusUser(t, e, b); u["email"] != markEmail || u["name"] != markName {
			t.Fatalf("%s: stored profile changed: %v", name, u)
		}
	}
	if strings.Contains(logs.String(), "EVIL") || strings.Contains(logs.String(), "evil@") {
		t.Fatalf("the log carries a refused answer's values:\n%s", logs.String())
	}
	if rows := membersBySub(t, e, adminSession(t, e, f)); rows[subReader]["email"] != nil {
		t.Fatalf("another sub's answer was stored for %s: %v", subReader, rows[subReader])
	}
	f.prov.Update(func(s *oidctest.Settings) {
		s.Userinfo = nil
		s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Name: "새 이름"}}
	})
	b := newBrowser()
	f.login(e, b, subAdmin)
	if u := statusUser(t, e, b); u["email"] != nil || u["name"] != "새 이름" {
		t.Fatalf("a missing email was not cleared: %v", u)
	}
}

// B7: a re-authentication refreshes the profile as a login does.
func TestProfile_reauthRefreshes(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Name: "처음"}})
	b := newBrowser()
	f.login(e, b, subAdmin)
	f.prov.Update(func(s *oidctest.Settings) { s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Name: "다시"}} })
	if w := f.reauth(e, b, subAdmin); w.Code != http.StatusFound {
		t.Fatalf("reauth = %d", w.Code)
	}
	if u := statusUser(t, e, b); u["name"] != "다시" {
		t.Fatalf("after reauth name = %v", u["name"])
	}
}

// B6: a refused sub's profile is not stored, and no profile value decides
// anything: a stranger with a member's address stays out, a member whose
// address changed stays in.
func TestProfile_decisionsUseTheSubOnly(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{
		subReader:   {Email: "same@example.test"},
		subStranger: {Email: "same@example.test", Name: "stranger"},
	})
	f.login(e, newBrowser(), subReader)
	sb := newBrowser()
	cb := f.prov.Authorize(t, f.start(e, sb, ""), subStranger)
	if w := sb.get(e, cb, htmlPage); w.Code != http.StatusForbidden {
		t.Fatalf("stranger callback = %d", w.Code)
	}
	if w := sb.get(e, "/api/series"); w.Code != http.StatusUnauthorized {
		t.Fatalf("stranger got a session: %d", w.Code)
	}
	all, err := e.srv.oidc.Profiles(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := all[subStranger]; ok {
		t.Fatal("the refused stranger's profile was stored")
	}
	f.prov.Update(func(s *oidctest.Settings) {
		s.Profiles = map[string]oidctest.UserProfile{subReader: {Email: "changed@example.test"}}
	})
	rb := newBrowser()
	f.login(e, rb, subReader)
	if w := rb.get(e, "/api/series"); w.Code != http.StatusOK {
		t.Fatalf("a member whose email changed was refused: %d", w.Code)
	}
}

// G22: the two ways a provider treats a scope the client is not registered for.
func TestProfile_unregisteredScopes(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Email: markEmail, Name: markName}})
	f.prov.Update(func(s *oidctest.Settings) { s.RegisteredScopes = nil })
	b := newBrowser()
	if loc := f.login(e, b, subAdmin); loc != "/" {
		t.Fatalf("dropped scopes: login went to %q", loc)
	}
	if u := statusUser(t, e, b); u["email"] != nil || u["name"] != nil {
		t.Fatalf("dropped scopes still gave a profile: %v", u)
	}
	f.prov.Update(func(s *oidctest.Settings) { s.RejectUnregistered = true })
	rb := newBrowser()
	cb := f.prov.Authorize(t, f.start(e, rb, ""), subAdmin)
	w := rb.get(e, cb, htmlPage)
	if w.Code == http.StatusFound {
		t.Fatalf("invalid_scope: callback redirected to %q", w.Header().Get("Location"))
	}
	if !strings.Contains(w.Body.String(), "로그인") {
		t.Fatalf("invalid_scope: callback %d %s", w.Code, w.Body.String())
	}
	t.Logf("invalid_scope callback: %d", w.Code)
	if w := rb.get(e, "/api/series"); w.Code != http.StatusUnauthorized {
		t.Fatalf("invalid_scope left a session: %d", w.Code)
	}
}

// C8, C10, F20: the profile is not exported, a removed member's row stays,
// and the audit trail and export carry no profile value.
func TestProfile_notExportedNotAuditedKeptOnRemoval(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subNewcomer: {Email: markEmail, Name: markName}})
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	nb := newBrowser()
	f.login(e, nb, subNewcomer)
	if w := nb.get(e, "/api/progress/export"); w.Code != http.StatusOK || strings.Contains(w.Body.String(), markEmail) ||
		strings.Contains(w.Body.String(), markName) {
		t.Fatalf("export = %d and carries the profile: %s", w.Code, w.Body.String())
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d: %s", w.Code, w.Body.String())
	}
	w := admin.get(e, "/api/members")
	if strings.Contains(w.Body.String(), markEmail) || strings.Contains(w.Body.String(), markName) {
		t.Fatalf("the audit trail or a removed member carries the profile: %s", w.Body.String())
	}
	all, err := e.srv.oidc.Profiles(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if all[subNewcomer].Email != markEmail {
		t.Fatal("removing the member deleted the profile row; E-80 keeps it like the user_* rows")
	}
}

// D14: the same picture is not downloaded again; a changed or removed one
// replaces or deletes the stored avatar.
func TestProfile_avatarFollowsThePicture(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Picture: "ok"}})
	count := func() int {
		n := 0
		for _, p := range f.prov.Requests() {
			if p == "/pictures/ok" {
				n++
			}
		}
		return n
	}
	b := newBrowser()
	f.login(e, b, subAdmin)
	waitAvatar(t, e, b, true)
	f.login(e, b, subAdmin)
	if u := waitAvatar(t, e, b, true); u["avatar_url"] == nil || count() != 1 {
		t.Fatalf("second login: avatar %v, %d downloads, want kept and 1", u["avatar_url"], count())
	}
	f.prov.Update(func(s *oidctest.Settings) { s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Picture: "404"}} })
	f.login(e, b, subAdmin)
	if u := statusUser(t, e, b); u["avatar_url"] != nil {
		t.Fatalf("a changed picture kept the old avatar: %v", u)
	}
	f.prov.Update(func(s *oidctest.Settings) { s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Picture: "ok"}} })
	f.login(e, b, subAdmin)
	waitAvatar(t, e, b, true)
	f.prov.Update(func(s *oidctest.Settings) { s.Profiles = map[string]oidctest.UserProfile{subAdmin: {}} })
	f.login(e, b, subAdmin)
	if u := statusUser(t, e, b); u["avatar_url"] != nil {
		t.Fatalf("a removed picture kept the avatar: %v", u)
	}
	if w := b.get(e, "/api/auth/avatar"); w.Code != http.StatusNotFound {
		t.Fatalf("avatar after removal = %d", w.Code)
	}
}

// D11: with picture_hosts empty, the default, nothing is downloaded.
func TestProfile_noPictureHostsNoDownload(t *testing.T) {
	f := newOIDCFixture(t)
	f.scopes = []string{"openid", "profile"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.RegisteredScopes = []string{"openid", "profile"}
		s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Name: "n", Picture: "ok"}}
	})
	e := newEnv(t, withStatic(), withOIDC(f))
	b := newBrowser()
	f.login(e, b, subAdmin)
	time.Sleep(100 * time.Millisecond)
	if slices.Contains(f.prov.Requests(), "/pictures/ok") {
		t.Fatal("a picture was downloaded with picture_hosts empty")
	}
	if u := statusUser(t, e, b); u["name"] != "n" || u["avatar_url"] != nil {
		t.Fatalf("status = %v", u)
	}
}

// A1: any order the configuration allows reaches the provider as one
// canonical scope and signs in.
func TestProfile_scopeOrderIsCanonical(t *testing.T) {
	f := newOIDCFixture(t)
	f.scopes = []string{"profile", "openid", "email"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.RegisteredScopes = []string{"openid", "email", "profile"}
		s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Name: "n"}}
	})
	e := newEnv(t, withStatic(), withOIDC(f))
	if got := f.prov.AuthorizeQuery(t, f.start(e, newBrowser(), "")).Get("scope"); got != "openid email profile" {
		t.Fatalf("scope = %q", got)
	}
	b := newBrowser()
	if loc := f.login(e, b, subAdmin); loc != "/" {
		t.Fatalf("login went to %q", loc)
	}
	if u := statusUser(t, e, b); u["name"] != "n" {
		t.Fatalf("status = %v", u)
	}
}
