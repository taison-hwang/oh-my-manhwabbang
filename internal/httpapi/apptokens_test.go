package httpapi

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"shelf/internal/principal"
	"shelf/internal/userdata"
)

const appTokensURL = "/api/app-tokens"

func issueToken(e *env, b *browser, name string) AppTokenCreated {
	e.t.Helper()
	w := b.call(e, http.MethodPost, appTokensURL, `{"name":"`+name+`"}`)
	var out AppTokenCreated
	if w.Code != http.StatusCreated {
		e.t.Fatalf("POST %s = %d: %s", appTokensURL, w.Code, w.Body)
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || out.Token == "" {
		e.t.Fatalf("%v: %s", err, w.Body)
	}
	return out
}

func tokensOf(e *env, b *browser) []AppTokenEntry {
	e.t.Helper()
	w := b.get(e, appTokensURL)
	var out AppTokensResponse
	if err := json.Unmarshal(w.Body.Bytes(), &out); w.Code != http.StatusOK || err != nil {
		e.t.Fatalf("GET %s = %d, %v: %s", appTokensURL, w.Code, err, w.Body)
	}
	return out.Tokens
}

func wantChallenge(t *testing.T, w *httptest.ResponseRecorder) {
	t.Helper()
	errorBody(t, w, http.StatusUnauthorized, CodeUnauthorized)
	if got := w.Header().Get("WWW-Authenticate"); got != `Basic realm="SHELF OPDS", charset="UTF-8"` {
		t.Errorf("WWW-Authenticate = %q", got)
	}
}

func TestAppTokens_issueListRevoke(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	b := signedIn(t, e, f, subReader)
	if w := b.get(e, appTokensURL); strings.TrimSpace(w.Body.String()) != `{"tokens":[]}` {
		t.Errorf("the empty list = %s", w.Body)
	}
	w := b.call(e, http.MethodPost, appTokensURL, `{"name":"  침실 리더  "}`)
	var made AppTokenCreated
	if err := json.Unmarshal(w.Body.Bytes(), &made); w.Code != http.StatusCreated || err != nil {
		t.Fatalf("= %d, %v: %s", w.Code, err, w.Body)
	}
	if made.Name != "침실 리더" || made.CreatedAt != f.now().Unix() || made.ID <= 0 {
		t.Errorf("created = %+v", made)
	}
	if cc := w.Header().Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Errorf("the response that carries the value has Cache-Control %q", cc)
	}
	list := b.get(e, appTokensURL)
	assertGolden(t, "app_tokens", list.Body.Bytes())
	if strings.Contains(list.Body.String(), made.Token) {
		t.Error("the list shows the value again")
	}

	if w := e.get(opdsCatalogURL, withBasic(made.Token)); w.Code != http.StatusOK {
		t.Fatalf("the reader = %d: %s", w.Code, w.Body)
	}
	if w := b.call(e, http.MethodDelete, fmt.Sprintf("%s/%d", appTokensURL, made.ID), ""); w.Code != http.StatusNoContent {
		t.Fatalf("revoke = %d: %s", w.Code, w.Body)
	}
	wantChallenge(t, e.get(opdsCatalogURL, withBasic(made.Token)))
	if got := tokensOf(e, b); len(got) != 0 {
		t.Errorf("after the revoke the list = %v", got)
	}
}

func TestAppTokens_badInput(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	b := signedIn(t, e, f, subReader)
	for _, body := range []string{`{}`, `{"name":""}`, `{"name":"   "}`, `{"name":"` + strings.Repeat("가", 41) + `"}`, `{"name":1}`, `nope`,
		`{"name":"x","sub":"` + subAdmin + `"}`} {
		errorBody(t, b.call(e, http.MethodPost, appTokensURL, body), http.StatusBadRequest, CodeBadRequest)
	}
	issueToken(e, b, strings.Repeat("가", 40))
	for path, want := range map[string]int{"/x": 400, "/0": 400, "/-1": 400, "/999": 404} {
		if w := b.call(e, http.MethodDelete, appTokensURL+path, ""); w.Code != want {
			t.Errorf("DELETE %s = %d, want %d", path, w.Code, want)
		}
	}
}

// Criterion 16, with an administrator as the second user.
func TestAppTokens_anotherUsersTokenIsNeitherSeenNorTouched(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	reader, admin := signedIn(t, e, f, subReader), adminSession(t, e, f)
	mine := issueToken(e, reader, "mine")
	if got := tokensOf(e, admin); len(got) != 0 {
		t.Errorf("an administrator sees %v", got)
	}
	errorBody(t, admin.call(e, http.MethodDelete, fmt.Sprintf("%s/%d", appTokensURL, mine.ID), ""), http.StatusNotFound, CodeNotFound)
	issueToken(e, admin, "theirs")
	if got := tokensOf(e, reader); len(got) != 1 || got[0].ID != mine.ID {
		t.Errorf("an administrator's create changed the reader's list: %v", got)
	}
	if w := e.get(opdsCatalogURL, withBasic(mine.Token)); w.Code != http.StatusOK {
		t.Errorf("the token = %d after another user's delete", w.Code)
	}
}

func TestAppTokens_tenAtMost(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	b := signedIn(t, e, f, subReader)
	var made, full atomic.Int32
	var wg sync.WaitGroup
	for range 25 {
		wg.Go(func() {
			w := e.do(http.MethodPost, appTokensURL, strings.NewReader(`{"name":"x"}`), b.send, sameSite,
				func(r *http.Request) { r.Header.Set("Content-Type", "application/json") })
			switch w.Code {
			case http.StatusCreated:
				made.Add(1)
			case http.StatusConflict:
				full.Add(1)
			default:
				t.Errorf("= %d: %s", w.Code, w.Body)
			}
		})
	}
	wg.Wait()
	if made.Load() != 10 || full.Load() != 15 || len(tokensOf(e, b)) != 10 {
		t.Errorf("%d created, %d refused, %d listed", made.Load(), full.Load(), len(tokensOf(e, b)))
	}
	wantReason(t, b.call(e, http.MethodPost, appTokensURL, `{"name":"x"}`), http.StatusConflict, CodeConflict, "token_limit")
}

// Criterion 17.
func TestAppTokens_removingAMemberEndsThemForGood(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	guest := signedIn(t, e, f, subNewcomer)
	old := issueToken(e, guest, "old")
	if w := e.get(opdsCatalogURL, withBasic(old.Token)); w.Code != http.StatusOK {
		t.Fatalf("before the removal = %d", w.Code)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", w.Code)
	}
	wantChallenge(t, e.get(opdsCatalogURL, withBasic(old.Token)))
	addMember(t, e, admin, subNewcomer)
	wantChallenge(t, e.get(opdsCatalogURL, withBasic(old.Token)))
	guest = signedIn(t, e, f, subNewcomer)
	if got := tokensOf(e, guest); len(got) != 0 {
		t.Errorf("after being added again the list = %v", got)
	}
	if w := e.get(opdsCatalogURL, withBasic(issueToken(e, guest, "new").Token)); w.Code != http.StatusOK {
		t.Errorf("a new token = %d", w.Code)
	}
}

// With the catalogue off, a removal must still reach the tokens it left.
func TestAppTokens_removalWhileOPDSIsOff(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	if _, _, err := e.srv.oidc.CreateAppToken(t.Context(), subNewcomer, "from when it was on"); err != nil {
		t.Fatal(err)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", w.Code)
	}
	if got, err := e.srv.oidc.AppTokens(t.Context(), subNewcomer); err != nil || len(got) != 0 {
		t.Errorf("left behind: %v, %v", got, err)
	}
}

// The tokens go first, so a half-done removal leaves a member without tokens
// and never tokens without a member.
func TestAppTokens_aFailedTokenDeleteKeepsTheMember(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	if _, _, err := e.srv.oidc.CreateAppToken(t.Context(), subNewcomer, "x"); err != nil {
		t.Fatal(err)
	}
	db := rawDB(t, authDBPath(e))
	if _, err := db.Exec(`CREATE TRIGGER op6_fail BEFORE DELETE ON app_tokens BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
		t.Fatal(err)
	}
	errorBody(t, admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""), http.StatusInternalServerError, CodeInternal)
	if member, _, err := e.user.MemberRole(t.Context(), subNewcomer); err != nil || !member {
		t.Errorf("the member is gone (%v) while the tokens stay", err)
	}
	if _, err := db.Exec(`DROP TRIGGER op6_fail`); err != nil {
		t.Fatal(err)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Errorf("the retry = %d: %s", w.Code, w.Body)
	}
}

// A create that passed the session check before the removal must not leave a
// token behind it.
func TestAppTokens_aCreateThatWaitedForTheRemovalIsRefused(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	r := httptest.NewRequest(http.MethodPost, appTokensURL, strings.NewReader(`{"name":"x"}`))
	r.Header.Set("Content-Type", "application/json")
	r = r.WithContext(principal.With(r.Context(), principal.Principal{Sub: subNewcomer}))
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Fatal(w.Code)
	}
	w := httptest.NewRecorder()
	e.srv.h(e.srv.handleCreateAppToken)(w, r)
	wantReason(t, w, http.StatusForbidden, CodeForbidden, "not_allowed")
	if got, _ := e.srv.oidc.AppTokens(t.Context(), subNewcomer); len(got) != 0 {
		t.Errorf("a removed member got %v", got)
	}
}

// An older SHELF run in between removes a member without knowing the table.
func TestAppTokens_startupDropsTheTokensOfAMemberRemovedByAnOlderVersion(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	ctx := t.Context()
	if err := e.user.AddMember(ctx, subAdmin, subNewcomer, ""); err != nil {
		t.Fatal(err)
	}
	f.advance(-time.Hour)
	_, old, err := e.srv.oidc.CreateAppToken(ctx, subNewcomer, "x")
	if err != nil {
		t.Fatal(err)
	}
	_, kept, err := e.srv.oidc.CreateAppToken(ctx, subReader, "x")
	if err != nil {
		t.Fatal(err)
	}
	f.advance(time.Hour)
	_ = e.srv.Close()
	if err := errors.Join(e.user.RemoveMember(ctx, subAdmin, subNewcomer), e.user.AddMember(ctx, subAdmin, subNewcomer, "")); err != nil {
		t.Fatal(err)
	}
	user, now := f.attach(e)
	srv, err := New(Options{Config: e.cfg, Index: e.idx, UserData: user, PerUser: true, Now: now, Logger: discard()})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = srv.Close() }()
	for value, want := range map[string]int{old: http.StatusUnauthorized, kept: http.StatusOK} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, opdsCatalogURL, nil)
		withBasic(value)(r)
		if srv.ServeHTTP(w, r); w.Code != want {
			t.Errorf("= %d, want %d", w.Code, want)
		}
	}
}

// Criterion 17's other half: the configured list only shuts the token out.
func TestAppTokens_leavingTheConfiguredListShutsOutWithoutDeleting(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	tok := issueToken(e, signedIn(t, e, f, subReader), "x")
	_ = e.srv.Close()
	for _, step := range []struct {
		allow []string
		want  int
	}{{[]string{subAdmin}, http.StatusUnauthorized}, {[]string{subAdmin, subReader}, http.StatusOK}} {
		e.cfg.Auth.OIDC.AllowedSubs = step.allow
		user, now := f.attach(e)
		srv, err := New(Options{Config: e.cfg, Index: e.idx, UserData: user, PerUser: true, Now: now, Logger: discard()})
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, opdsCatalogURL, nil)
		withBasic(tok.Token)(r)
		if srv.ServeHTTP(w, r); w.Code != step.want {
			t.Errorf("with allowed_subs %v = %d, want %d", step.allow, w.Code, step.want)
		}
		_ = srv.Close()
	}
}

// Criterion 18. The owner is an administrator, so nothing here is refused for
// want of a role.
func TestAppTokens_openNothingButTheCatalogue(t *testing.T) {
	for _, base := range []string{"", "/reader"} {
		e, f := newOIDCEnv(t, withOPDS(), withBasePath(base))
		b := newBrowser()
		f.login(e, b, subAdmin)
		w := b.call(e, http.MethodPost, base+appTokensURL, `{"name":"x"}`)
		var tok AppTokenCreated
		if err := json.Unmarshal(w.Body.Bytes(), &tok); w.Code != http.StatusCreated || err != nil {
			t.Fatalf("%d %v", w.Code, err)
		}
		basic := withBasic(tok.Token)

		for _, p := range opdsPaths(e) {
			for _, m := range []string{http.MethodGet, http.MethodHead} {
				w := e.do(m, base+p, nil, basic)
				if cc := w.Header().Get("Cache-Control"); w.Code != http.StatusOK || !strings.Contains(cc, "private") || strings.Contains(cc, "public") {
					t.Errorf("%s %s = %d, Cache-Control %q", m, p, w.Code, cc)
				}
			}
			for _, m := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
				for name, origin := range map[string]func(*http.Request){"no Origin": func(*http.Request) {}, "our Origin": sameSite} {
					if w := e.do(m, base+p, nil, basic, origin); w.Code != http.StatusMethodNotAllowed {
						t.Errorf("%s %s with %s = %d, want 405", m, p, name, w.Code)
					}
				}
			}
			wantChallenge(t, e.get(base+p))
			wantChallenge(t, e.get(base+p, withBasic("wrong")))
			wantChallenge(t, e.get(base+p, htmlPage))
		}

		for _, p := range []string{"/", "/index.html", "/library", "/opds", "/OPDS/v1.2/catalog", "/%6fpds/v1.2/catalog",
			appTokensURL, "/api/series", "/api/settings", "/api/members", "/api/signups", "/api/notifications", "/api/roots", "/api/continue",
			"/api/progress/export", "/api/auth/avatar", "/api/books/" + e.bookZipID + "/pages/1", "/api/series/" + e.seriesFolderID + "/cover"} {
			w := e.get(base+p, basic)
			if w.Code != http.StatusUnauthorized || w.Header().Get("WWW-Authenticate") != "" {
				t.Errorf("GET %s with a token = %d, WWW-Authenticate %q", p, w.Code, w.Header().Get("WWW-Authenticate"))
			}
		}
		for p, m := range map[string]string{appTokensURL: "POST", appTokensURL + "/1": "DELETE", "/api/scan": "POST", "/api/settings": "PUT",
			"/api/members": "POST", "/api/books/" + e.bookZipID + "/progress": "PUT", "/api/cache": "DELETE"} {
			if w := e.do(m, base+p, strings.NewReader(`{}`), basic, sameSite); w.Code != http.StatusUnauthorized {
				t.Errorf("%s %s with a token = %d", m, p, w.Code)
			}
		}
		for _, p := range []string{"/opds/../api/series", "/opds/%2e%2e/api/series", "/opds/..%2fapi/series", "/opds//api/series"} {
			w := e.get(base+p, basic)
			if to := w.Header().Get("Location"); to != "" {
				w = e.get(to, basic)
			}
			if w.Code == http.StatusOK {
				t.Errorf("GET %s with a token = 200: %s", p, w.Body)
			}
		}
	}
}

// No page under /opds/ shows the role, so only the gate itself can tell.
func TestAppTokens_anAdministratorsTokenIsNotAnAdministrator(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	tok := issueToken(e, signedIn(t, e, f, subAdmin), "x")
	r := httptest.NewRequest(http.MethodGet, opdsCatalogURL, nil)
	withBasic(tok.Token)(r)
	var got principal.Principal
	e.srv.serveOPDSWithAppToken(httptest.NewRecorder(), r, http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got, _ = principal.From(r.Context())
	}))
	if want := (principal.Principal{Sub: subAdmin}); got != want {
		t.Errorf("the principal = %+v, want %+v", got, want)
	}
}

func TestAppTokens_twoUsersWithDifferentProgressGetTheSameFeeds(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	a := issueToken(e, signedIn(t, e, f, subReader), "a").Token
	b := issueToken(e, signedIn(t, e, f, subAdmin), "b").Token
	if _, err := e.user.PutProgress(principal.With(t.Context(), principal.Principal{Sub: subReader}), userdata.ProgressUpdate{
		BookID: e.bookZipID, SeriesID: e.seriesFolderID, RootName: rootName, BookPath: "p", Page: 2, PageCount: 3}); err != nil {
		t.Fatal(err)
	}
	for _, p := range opdsPaths(e)[:3] {
		x, y := e.get(p, withBasic(a)), e.get(p, withBasic(b))
		if x.Code != http.StatusOK || !bytes.Equal(x.Body.Bytes(), y.Body.Bytes()) {
			t.Errorf("%s differs between two users (%d)", p, x.Code)
		}
	}
}

func TestAppTokens_aSessionStillOpensTheCatalogue(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	b := signedIn(t, e, f, subReader)
	if w := b.get(e, opdsCatalogURL); w.Code != http.StatusOK {
		t.Errorf("= %d", w.Code)
	}
	f.advance(48 * 365 * time.Hour)
	wantChallenge(t, b.get(e, opdsCatalogURL))
}

func TestAppTokens_offOrAnotherMode(t *testing.T) {
	e, f := newOIDCEnv(t)
	b := signedIn(t, e, f, subReader)
	_, value, err := e.srv.oidc.CreateAppToken(t.Context(), subReader, "from when it was on")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range opdsPaths(e) {
		if w := e.get(p, withBasic(value)); w.Code != http.StatusUnauthorized || w.Header().Get("WWW-Authenticate") != "" {
			t.Errorf("off: %s with a valid token = %d", p, w.Code)
		}
	}
	wantReason(t, b.get(e, appTokensURL), http.StatusNotFound, CodeNotFound, "opds_disabled")
	wantReason(t, b.call(e, http.MethodPost, appTokensURL, `{"name":"x"}`), http.StatusNotFound, CodeNotFound, "opds_disabled")
	wantReason(t, b.call(e, http.MethodDelete, appTokensURL+"/1", ""), http.StatusNotFound, CodeNotFound, "opds_disabled")

	none := newEnv(t, withOPDS())
	errorBody(t, none.get(appTokensURL), http.StatusNotFound, CodeNotFound)
	errorBody(t, none.jsonBody(http.MethodPost, appTokensURL, `{"name":"x"}`), http.StatusNotFound, CodeNotFound)
}

func TestAppTokens_writesNeedASessionFromThisSite(t *testing.T) {
	e, f := newOIDCEnv(t, withOPDS())
	b := signedIn(t, e, f, subReader)
	tok := issueToken(e, b, "x")
	for target, m := range map[string]string{appTokensURL: http.MethodPost, fmt.Sprintf("%s/%d", appTokensURL, tok.ID): http.MethodDelete} {
		wantReason(t, e.do(m, target, strings.NewReader(`{"name":"y"}`), b.send), http.StatusForbidden, CodeForbidden, "cross_origin")
		if w := e.do(m, target, strings.NewReader(`{"name":"y"}`), sameSite); w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without a session = %d", m, target, w.Code)
		}
	}
	if got := tokensOf(e, b); len(got) != 1 {
		t.Errorf("a refused write changed the list: %v", got)
	}
}

// Criterion 19.
func TestAppTokens_theValueIsInNeitherTheLogNorAuthDB(t *testing.T) {
	var log bytes.Buffer
	var mu sync.Mutex
	logger := slog.New(slog.NewTextHandler(lockedWriter{&mu, &log}, &slog.HandlerOptions{Level: slog.LevelDebug}))
	e, f := newOIDCEnv(t, withOPDS(), withLogger(logger))
	e.srv.logHTTP = true
	b := signedIn(t, e, f, subReader)
	tok := issueToken(e, b, "x")
	e.get(opdsCatalogURL, withBasic(tok.Token))
	b.call(e, http.MethodDelete, fmt.Sprintf("%s/%d", appTokensURL, tok.ID), "")
	e.get(opdsCatalogURL, withBasic(tok.Token))
	db, err := os.ReadFile(authDBPath(e))
	if err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if !strings.Contains(log.String(), "app token created") {
		t.Fatalf("the log has no trace of the create:\n%s", log.String())
	}
	for _, secret := range []string{tok.Token, base64.StdEncoding.EncodeToString([]byte("anyone:" + tok.Token))} {
		if strings.Contains(log.String(), secret) || bytes.Contains(db, []byte(secret)) {
			t.Error("the value is in the log or in auth.db")
		}
	}
}

type lockedWriter struct {
	mu *sync.Mutex
	b  *bytes.Buffer
}

func (w lockedWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.Write(p)
}
