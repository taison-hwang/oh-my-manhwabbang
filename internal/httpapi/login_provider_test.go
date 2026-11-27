package httpapi

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"shelf/internal/auth/oidc/oidctest"
)

// Ruling E-80 §2.9: login_provider is the provider of this login, as uni-auth's
// userinfo names it under the profile scope.

func loginProviderOf(t *testing.T, e *env, b *browser, sub string) (status, member any, inStatus, inMember bool) {
	t.Helper()
	u := statusUser(t, e, b)
	if u["sub"] != sub {
		t.Fatalf("status user = %v, want %s signed in", u, sub)
	}
	status, inStatus = u["login_provider"]
	member, inMember = membersBySub(t, e, b)[sub]["login_provider"]
	return
}

func TestLoginProvider_servedAsGiven(t *testing.T) {
	for _, v := range []string{"google", "kakao", "password", "naver", "0", strings.Repeat("a", 32), "line_works-2"} {
		t.Run(v, func(t *testing.T) {
			e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{
				subAdmin:  {Email: markEmail, Name: markName, LoginProvider: v},
				subReader: {Email: "reader@example.test"},
			})
			b := newBrowser()
			f.login(e, b, subAdmin)
			s, m, inS, inM := loginProviderOf(t, e, b, subAdmin)
			if !inS || !inM || s != v || m != v {
				t.Fatalf("login_provider: status %v (%t), members %v (%t); want %q in both", s, inS, m, inM, v)
			}
			f.login(e, newBrowser(), subReader)
			if row, ok := membersBySub(t, e, b)[subReader]["login_provider"]; ok {
				t.Fatalf("reader's userinfo has no login_provider, members has %v", row)
			}
		})
	}
}

func TestLoginProvider_absentKeyIsAbsent(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Email: markEmail, Name: markName}})
	b := newBrowser()
	f.login(e, b, subAdmin)
	if s, m, inS, inM := loginProviderOf(t, e, b, subAdmin); inS || inM {
		t.Fatalf("no key in userinfo, but status has %v (%t) and members %v (%t)", s, inS, m, inM)
	}
	if body := b.get(e, "/api/auth/status").Body.String(); strings.Contains(body, "login_provider") {
		t.Fatalf("status body names login_provider: %s", body)
	}
}

// A value outside ^[a-z0-9][a-z0-9_-]{0,31}$ is no value: the login succeeds,
// neither response has the key, and the log names its kind and length only.
func TestLoginProvider_rejectedValuesLeaveNoKey(t *testing.T) {
	long := strings.Repeat("a", 33)
	for name, v := range map[string]any{
		"number":         7,
		"array":          []string{"google"},
		"object":         map[string]string{"id": "google"},
		"null":           json.RawMessage("null"),
		"true":           true,
		"empty":          "",
		"upper":          "Google",
		"space":          "go ogle",
		"markup":         "<b>x</b>",
		"33 bytes":       long,
		"leading dash":   "-google",
		"leading under":  "_google",
		"trailing nl":    "google\n",
		"dot":            "google.com",
		"non-ascii":      "구글",
		"quoted string":  json.RawMessage(`"\u0067oogle\u0000"`),
		"fullwidth":      "ｇｏｏｇｌｅ",
		"capital inside": "goOgle",
	} {
		t.Run(name, func(t *testing.T) {
			e, f, logs := profileEnv(t, map[string]oidctest.UserProfile{
				subAdmin: {Email: markEmail, Name: markName, LoginProvider: v},
			})
			b := newBrowser()
			f.login(e, b, subAdmin)
			if s, m, inS, inM := loginProviderOf(t, e, b, subAdmin); inS || inM {
				t.Fatalf("%v was accepted: status %v (%t), members %v (%t)", v, s, inS, m, inM)
			}
			if u := statusUser(t, e, b); u["email"] != markEmail || u["name"] != markName {
				t.Fatalf("the rest of the profile was dropped with the provider: %v", u)
			}
			out := logs.String()
			if !strings.Contains(out, "login provider not accepted") {
				t.Fatalf("no log line for the rejected value:\n%s", out)
			}
			for _, leak := range []string{"Google", "go ogle", "<b>x</b>", long, "goOgle", "ｇｏｏｇｌｅ", "구글", "google.com", markEmail, markName, "access_token"} {
				if strings.Contains(out, leak) {
					t.Fatalf("the log carries %q:\n%s", leak, out)
				}
			}
		})
	}
}

// Each login overwrites the stored value with what its userinfo said: a login
// whose answer has no key clears it; other members keep theirs.
func TestLoginProvider_eachLoginOverwrites(t *testing.T) {
	e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{
		subAdmin:  {Email: markEmail, LoginProvider: "google"},
		subReader: {Email: "reader@example.test", LoginProvider: "password"},
	})
	f.login(e, newBrowser(), subReader)
	set := func(p any) {
		f.prov.Update(func(s *oidctest.Settings) {
			pr := s.Profiles[subAdmin]
			pr.LoginProvider = p
			s.Profiles[subAdmin] = pr
		})
	}
	check := func(step string, want any) {
		t.Helper()
		b := newBrowser()
		f.login(e, b, subAdmin)
		s, m, inS, inM := loginProviderOf(t, e, b, subAdmin)
		if want == nil {
			if inS || inM {
				t.Fatalf("%s: status %v (%t), members %v (%t); want no key", step, s, inS, m, inM)
			}
		} else if s != want || m != want {
			t.Fatalf("%s: status %v, members %v; want %v", step, s, m, want)
		}
		if r := membersBySub(t, e, b)[subReader]["login_provider"]; r != "password" {
			t.Fatalf("%s: the reader's value became %v", step, r)
		}
	}
	check("google", "google")
	set(nil)
	check("then no key", nil)
	set("google")
	check("google again", "google")
	set("kakao")
	check("then kakao", "kakao")
	set("Kakao")
	check("then a rejected value", nil)
}

// The value is read only where the installation asks for the profile scope,
// and only under its exact key.
func TestLoginProvider_onlyUnderProfileScopeAndExactKey(t *testing.T) {
	for _, tc := range []struct {
		name   string
		scopes []string
		answer map[string]any
		want   any
	}{
		{"email scope only", []string{"openid", "email"}, map[string]any{"email": markEmail, "login_provider": "google"}, nil},
		{"upper-case key", []string{"openid", "email", "profile"}, map[string]any{"LOGIN_PROVIDER": "kakao"}, nil},
		{"mixed-case key", []string{"openid", "email", "profile"}, map[string]any{"Login_Provider": "kakao"}, nil},
		{"exact key beside another case", []string{"openid", "email", "profile"},
			map[string]any{"LOGIN_PROVIDER": "kakao", "login_provider": "google"}, "google"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newOIDCFixture(t)
			f.scopes = tc.scopes
			f.prov.Update(func(s *oidctest.Settings) {
				s.RegisteredScopes = []string{"openid", "offline_access", "email", "profile"}
				s.Userinfo = func(w http.ResponseWriter, _ *http.Request) {
					body := map[string]any{"sub": subAdmin}
					for k, v := range tc.answer {
						body[k] = v
					}
					w.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(w).Encode(body)
				}
			})
			e := newEnv(t, withStatic(), withOIDC(f))
			b := newBrowser()
			f.login(e, b, subAdmin)
			s, m, inS, inM := loginProviderOf(t, e, b, subAdmin)
			if tc.want == nil {
				if inS || inM {
					t.Fatalf("status %v (%t), members %v (%t); want no key", s, inS, m, inM)
				}
			} else if s != tc.want || m != tc.want {
				t.Fatalf("status %v, members %v; want %v", s, m, tc.want)
			}
		})
	}
}

// A value stored while the profile scope was on is not served once it is off.
func TestLoginProvider_storedValueHiddenWithoutProfileScope(t *testing.T) {
	f := newOIDCFixture(t)
	f.scopes = []string{"openid", "email"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.RegisteredScopes = []string{"openid", "offline_access", "email", "profile"}
		s.Profiles = map[string]oidctest.UserProfile{subAdmin: {Email: markEmail}}
	})
	e := newEnv(t, withStatic(), withOIDC(f))
	b := newBrowser()
	f.login(e, b, subAdmin)
	db, err := sql.Open("sqlite", "file:"+filepath.Join(e.dir, "data", "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if _, err := db.Exec(`UPDATE user_profiles SET login_provider = 'google' WHERE user_sub = ?`, subAdmin); err != nil {
		t.Fatal(err)
	}
	if s, m, inS, inM := loginProviderOf(t, e, b, subAdmin); inS || inM {
		t.Fatalf("a stored value is served without the profile scope: status %v (%t), members %v (%t)", s, inS, m, inM)
	}
	if u := statusUser(t, e, b); u["email"] != markEmail {
		t.Fatalf("the email went with it: %v", u)
	}
}
