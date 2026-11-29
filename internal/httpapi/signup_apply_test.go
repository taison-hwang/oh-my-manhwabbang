package httpapi

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"shelf/internal/auth/oidc/oidctest"
	"shelf/internal/auth/signup"
)

// The applicant's side of amendment A-24 (ruling E-81, spec D1–D20, S1–S5):
// the sign-in page's method buttons and the request, waiting, rejected and
// full pages the callback draws. Every test runs the real router against the
// fake uni-auth; requests are filed only by the callback.

const (
	txtSignupEntry = "처음이신가요? 가입하고 이용 신청하기"
	txtRestartNote = "가입이나 로그인이 15분 안에 끝나지 않았거나 uni-auth 화면에서 멈췄다면 여기서 다시 시작하세요"
	txtAsk         = "이 서재 이용을 신청하시겠습니까?"
	txtApply       = "이용 신청"
	txtWaiting     = "관리자가 승인하면 이 서재에 들어올 수 있습니다"
	txtRecheck     = "상태 다시 확인"
	txtWithdraw    = "신청 취소"
	txtRejected    = "관리자가 이 서재 이용 신청을 받아들이지 않았습니다"
	txtFull        = "지금은 신청을 받을 수 없습니다"
	txtOtherMethod = "다른 방법으로 로그인"
	subDBAdmin     = "sub-dbadmin-0001"
)

// sameOriginNav is what a browser sends when the user follows a link on this
// site's own page.
func sameOriginNav(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "same-origin") }

func crossSiteNav(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") }

// visit signs b in at the fake as sub through start?query and returns the
// callback's answer.
func (f *oidcFixture) visit(e *env, b *browser, sub, query string, nav ...func(*http.Request)) *httptest.ResponseRecorder {
	e.t.Helper()
	w := b.get(e, "/api/auth/oidc/start"+query, nav...)
	if w.Code != http.StatusFound {
		e.t.Fatalf("start%s = %d %s", query, w.Code, w.Body.String())
	}
	return b.get(e, f.prov.Authorize(e.t, w.Header().Get("Location"), sub))
}

func hasSession(b *browser) bool {
	for name := range b.cookies {
		if strings.HasSuffix(name, "shelf_sid") {
			return true
		}
	}
	return false
}

func requestOf(t *testing.T, e *env, sub string) (signup.Request, bool) {
	t.Helper()
	r, ok, err := e.srv.oidc.Signups().Get(t.Context(), sub)
	if err != nil {
		t.Fatal(err)
	}
	return r, ok
}

func profileStored(t *testing.T, e *env, sub string) bool {
	t.Helper()
	_, ok, err := e.srv.oidc.Profile(t.Context(), sub)
	if err != nil {
		t.Fatal(err)
	}
	return ok
}

func countReceived(t *testing.T, e *env, admin, sub string) int {
	t.Helper()
	ns, _, err := e.srv.oidc.Signups().Notifications(t.Context(), admin)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, x := range ns {
		if x.Kind == signup.SignupReceived && x.Subject == sub {
			n++
		}
	}
	return n
}

func wantPage(t *testing.T, w *httptest.ResponseRecorder, status int, texts ...string) {
	t.Helper()
	if w.Code != status {
		t.Fatalf("status = %d, want %d; body %s", w.Code, status, w.Body.String())
	}
	if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("Content-Type = %q, want a server-rendered page", ct)
	}
	for _, s := range texts {
		if !strings.Contains(w.Body.String(), s) {
			t.Errorf("page lacks %q:\n%s", s, w.Body.String())
		}
	}
}

// applicantProfiles gives the fake two applicants' userinfo; newSignupEnv
// already lets pictures come from the fake's loopback origin.
func applicantProfiles(f *oidcFixture) {
	f.prov.Update(func(s *oidctest.Settings) {
		s.Profiles = map[string]oidctest.UserProfile{
			subApplicant:  {Email: "applicant@example.test", EmailVerified: true, Name: "신청자 이름", Picture: "ok"},
			subApplicant2: {},
		}
	})
}

// SG-1 / A-24: with no method list and signup requests off every page the
// sign-in path draws is byte for byte the page before E-81 (recorded on main
// 672fd74 under testdata/signup_off/pages).
func TestSignupApply_pagesUnchangedWithBothSwitchesOff(t *testing.T) {
	e, f := newOIDCEnv(t)
	got := map[string][]byte{}
	b := newBrowser()
	got["login"] = b.get(e, "/series/x", htmlPage).Body.Bytes()
	got["restart"] = b.get(e, "/api/auth/oidc/callback?state=nope").Body.Bytes()
	got["not_allowed"] = f.visit(e, newBrowser(), subStranger, "?apply=1", sameOriginNav).Body.Bytes()
	r := signedIn(t, e, f, subReader)
	got["logged_out"] = r.post(e, "/api/auth/logout", func(q *http.Request) {
		q.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}).Body.Bytes()
	for name, body := range got {
		want, err := os.ReadFile(filepath.Join("testdata", "signup_off", "pages", name+".html"))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(body, want) {
			t.Errorf("%s page changed with both switches off:\n got %s\nwant %s", name, body, want)
		}
	}
}

// SG-23 / D19: one button per configured method in order, the quiet link, and
// idp_hint for a provider only.
func TestSignupApply_methodButtonsSendIdpHintOnly(t *testing.T) {
	f := newOIDCFixture(t)
	f.loginMethods = []string{"google", "kakao", "email", "naver"}
	e := newEnv(t, withStatic(), withOIDC(f))
	page := newBrowser().get(e, "/series/x", htmlPage)
	body := page.Body.String()
	order := []string{
		`href="/api/auth/oidc/start?return=%2Fseries%2Fx&amp;method=google">Google로 계속</a>`,
		`href="/api/auth/oidc/start?return=%2Fseries%2Fx&amp;method=kakao">카카오로 계속</a>`,
		`href="/api/auth/oidc/start?return=%2Fseries%2Fx&amp;method=email">이메일로 로그인</a>`,
		`href="/api/auth/oidc/start?return=%2Fseries%2Fx&amp;method=naver">naver로 계속</a>`,
		`href="/api/auth/oidc/start?return=%2Fseries%2Fx">` + txtOtherMethod + `</a>`,
	}
	at := 0
	for _, s := range order {
		i := strings.Index(body[at:], s)
		if i < 0 {
			t.Fatalf("sign-in page lacks, or misorders, %s:\n%s", s, body)
		}
		at += i + len(s)
	}
	if strings.Contains(body, "uni-auth로 로그인") || strings.Contains(body, txtSignupEntry) || strings.Contains(body, txtRestartNote) {
		t.Errorf("a method list alone drew the single button or the signup texts:\n%s", body)
	}
	for _, page := range []string{"/api/auth/oidc/callback?state=nope"} {
		if b := newBrowser().get(e, page).Body.String(); !strings.Contains(b, "method=google") {
			t.Errorf("%s has no method buttons:\n%s", page, b)
		}
	}

	cases := []struct {
		query, hint string
	}{
		{"?method=google", "google"},
		{"?method=kakao&return=/series/x", "kakao"},
		{"?method=naver", "naver"},
		{"?method=email", ""},
		{"?method=Google", ""},
		{"?method=", ""},
		{"?method=github", ""},
		{"?method=google&method=kakao", ""},
		{"", ""},
	}
	for _, c := range cases {
		q := f.prov.AuthorizeQuery(t, f.start(e, newBrowser(), c.query))
		if got := q.Get("idp_hint"); got != c.hint || len(q["idp_hint"]) > 1 {
			t.Errorf("start%s: idp_hint = %q, want %q", c.query, q["idp_hint"], c.hint)
		}
		for _, banned := range []string{"login_hint", "screen_hint"} {
			if q.Has(banned) {
				t.Errorf("start%s sent %s", c.query, banned)
			}
		}
		if p := q.Get("prompt"); p != "" {
			t.Errorf("start%s: prompt = %q, want none sent", c.query, p)
		}
	}

	admin := signedIn(t, e, f, subAdmin)
	loc := f.start(e, admin, "?reauth=1&method=google&return=/settings")
	if q := f.prov.AuthorizeQuery(t, loc); q.Has("idp_hint") || q.Get("prompt") != "login" {
		t.Errorf("reauth with a method: %v, want prompt=login and no hint", q)
	}
}

// D19: a hint survives the prompt=none fallback to the interactive retry.
func TestSignupApply_hintSurvivesThePromptNoneFallback(t *testing.T) {
	f := newOIDCFixture(t)
	f.loginMethods = []string{"google"}
	e := newEnv(t, withStatic(), withOIDC(f))
	b := signedIn(t, e, f, subReader)
	f.advance(13 * time.Hour)
	loc := f.start(e, b, "?method=google")
	q := f.prov.AuthorizeQuery(t, loc)
	if q.Get("prompt") != "none" || q.Get("idp_hint") != "google" {
		t.Fatalf("expired session start = %v, want prompt=none with the hint", q)
	}
	w := b.get(e, f.prov.Deny(t, loc, "login_required"))
	if w.Code != http.StatusFound {
		t.Fatalf("fallback = %d %s", w.Code, w.Body.String())
	}
	next := f.prov.AuthorizeQuery(t, w.Header().Get("Location"))
	if next.Has("prompt") || next.Get("idp_hint") != "google" {
		t.Errorf("interactive retry = %v, want no prompt and idp_hint=google", next)
	}
}

// SG-24 / D20: the sign-in page with signup requests on has the signup entry
// and the restart note; a login abandoned at uni-auth leaves nothing behind and
// the restart link starts afresh.
func TestSignupApply_restartAfterAnAbandonedSignup(t *testing.T) {
	e, f := newSignupEnv(t)
	b := newBrowser()
	page := b.get(e, "/", htmlPage)
	wantPage(t, page, http.StatusUnauthorized, txtSignupEntry, txtRestartNote, "uni-auth로 로그인")
	// Started, then lost at uni-auth (an existing email, the 15 minutes, a
	// closed tab): no callback ever comes.
	f.start(e, b, "?apply=1")
	f.advance(16 * time.Minute)
	if _, ok := requestOf(t, e, subApplicant); ok {
		t.Fatal("an abandoned start filed a request")
	}
	again := b.get(e, "/", htmlPage)
	wantPage(t, again, http.StatusUnauthorized, txtRestartNote)
	if !strings.Contains(again.Body.String(), `href="/api/auth/oidc/start?return=%2F"`) {
		t.Fatalf("no restart link:\n%s", again.Body.String())
	}
	w := f.visit(e, b, subApplicant, "?return=%2F")
	wantPage(t, w, http.StatusForbidden, txtAsk)
	if _, ok := requestOf(t, e, subApplicant); ok || countReceived(t, e, subAdmin, subApplicant) != 0 {
		t.Fatal("the restarted sign-in filed a request or notified an admin")
	}
}

// SG-3 / SG-4 / S1: signing in files nothing; only the apply button and the
// verified callback that comes back file one request, and no session is made.
func TestSignupApply_onlyTheApplyButtonFilesARequest(t *testing.T) {
	e, f := newSignupEnv(t)
	applicantProfiles(f)
	b := newBrowser()
	w := f.visit(e, b, subApplicant, "")
	wantPage(t, w, http.StatusForbidden, txtAsk, `href="/api/auth/oidc/start?apply=1">`+txtApply+`</a>`)
	if strings.Contains(w.Body.String(), "applicant@example.test") || strings.Contains(w.Body.String(), "신청자 이름") {
		t.Error("the request page shows the profile")
	}
	if _, ok := requestOf(t, e, subApplicant); ok {
		t.Fatal("signing in filed a request")
	}
	if profileStored(t, e, subApplicant) {
		t.Error("signing in without applying stored the profile (E-80 §2.4 as amended)")
	}
	if hasSession(b) {
		t.Fatal("an applicant got a session")
	}

	for _, nav := range []func(*http.Request){func(*http.Request) {}, crossSiteNav} {
		w := f.visit(e, newBrowser(), subApplicant, "?apply=1", nav)
		wantPage(t, w, http.StatusForbidden, txtAsk)
		if _, ok := requestOf(t, e, subApplicant); ok {
			t.Fatal("an apply not opened from this site filed a request")
		}
	}

	w = f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	wantPage(t, w, http.StatusForbidden, txtWaiting, txtRecheck, txtWithdraw,
		`href="/api/auth/oidc/start">`+txtRecheck, `href="/api/auth/oidc/start?withdraw=1">`+txtWithdraw)
	req, ok := requestOf(t, e, subApplicant)
	if !ok || req.State != signup.Pending {
		t.Fatalf("request = %+v %t, want pending", req, ok)
	}
	if hasSession(b) {
		t.Fatal("a pending applicant got a session")
	}
	if !profileStored(t, e, subApplicant) {
		t.Error("filing the request did not store the profile")
	}
	for _, admin := range []string{subAdmin, subAdmin2} {
		if n := countReceived(t, e, admin, subApplicant); n != 1 {
			t.Errorf("%s got %d arrivals, want 1", admin, n)
		}
	}
	if n := countReceived(t, e, subReader, subApplicant); n != 0 {
		t.Errorf("a plain member got %d arrivals", n)
	}

	w = f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	wantPage(t, w, http.StatusForbidden, txtWaiting)
	if n := countReceived(t, e, subAdmin, subApplicant); n != 1 {
		t.Errorf("applying twice notified %d times", n)
	}
	w = f.visit(e, b, subApplicant, "")
	wantPage(t, w, http.StatusForbidden, txtWaiting)

	for _, path := range []string{"/api/books/x", "/api/series", "/api/notifications", "/api/signups", "/api/auth/status"} {
		resp := b.get(e, path)
		if path == "/api/auth/status" {
			if strings.Contains(resp.Body.String(), `"authenticated":true`) {
				t.Errorf("a pending applicant reads as signed in: %s", resp.Body.String())
			}
			continue
		}
		if resp.Code != http.StatusUnauthorized {
			t.Errorf("pending applicant %s = %d, want 401", path, resp.Code)
		}
	}
}

// Effective admins in the members table are notified too.
func TestSignupApply_tableAdminsAreNotified(t *testing.T) {
	e, f := newSignupEnv(t)
	f.allow = append(f.allow, subDBAdmin)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subDBAdmin+`"}`); w.Code != http.StatusCreated {
		t.Fatalf("add = %d %s", w.Code, w.Body.String())
	}
	if w := admin.call(e, http.MethodPatch, "/api/members/"+subDBAdmin, `{"admin":true}`); w.Code != http.StatusOK {
		t.Fatalf("grant = %d %s", w.Code, w.Body.String())
	}
	f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	if n := countReceived(t, e, subDBAdmin, subApplicant); n != 1 {
		t.Errorf("table admin got %d arrivals, want 1", n)
	}
}

// D17 / SG-16: withdrawing deletes the request and the profile; the admins'
// arrival reads as withdrawn.
func TestSignupApply_withdrawDeletesRequestAndProfile(t *testing.T) {
	e, f := newSignupEnv(t)
	applicantProfiles(f)
	b := newBrowser()
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	if w := f.visit(e, b, subApplicant, "?withdraw=1", crossSiteNav); !strings.Contains(w.Body.String(), txtWaiting) {
		t.Fatalf("a cross-site withdraw acted:\n%s", w.Body.String())
	}
	w := f.visit(e, b, subApplicant, "?withdraw=1", sameOriginNav)
	wantPage(t, w, http.StatusForbidden, txtAsk)
	if _, ok := requestOf(t, e, subApplicant); ok {
		t.Fatal("withdraw left the request")
	}
	if profileStored(t, e, subApplicant) {
		t.Error("withdraw left the profile")
	}
	ns, _, _ := e.srv.oidc.Signups().Notifications(t.Context(), subAdmin)
	if len(ns) != 1 || ns[0].Status != signup.StatusWithdrawn {
		t.Errorf("admin notifications = %+v, want one withdrawn", ns)
	}
}

// SG-7 / S4: a rejected applicant sees only the rejected page, cannot ask again,
// and their profile is gone.
func TestSignupApply_rejectionStandsAndDeletesTheProfile(t *testing.T) {
	e, f := newSignupEnv(t)
	applicantProfiles(f)
	b := newBrowser()
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""); w.Code != http.StatusOK {
		t.Fatalf("reject = %d %s", w.Code, w.Body.String())
	}
	if profileStored(t, e, subApplicant) {
		t.Error("the rejected applicant's profile is still stored")
	}
	for _, q := range []string{"", "?apply=1"} {
		w := f.visit(e, b, subApplicant, q, sameOriginNav)
		wantPage(t, w, http.StatusForbidden, txtRejected)
		if strings.Contains(w.Body.String(), "apply=1") || strings.Contains(w.Body.String(), ">"+txtApply+"</a>") {
			t.Errorf("the rejected page offers a request:\n%s", w.Body.String())
		}
	}
	if r, _ := requestOf(t, e, subApplicant); r.State != signup.Rejected {
		t.Errorf("request = %+v, want still rejected", r)
	}
	if profileStored(t, e, subApplicant) || hasSession(b) {
		t.Error("a rejected applicant's visit stored the profile or made a session")
	}
}

// S4 / §4.2: lifting a rejection is admin + reauth + same origin, audited
// once, and opens the request page again.
func TestSignupApply_liftingARejection(t *testing.T) {
	e, f := newSignupEnv(t)
	b := newBrowser()
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	target := "/api/signups/" + subApplicant
	if w := admin.call(e, http.MethodDelete, target, ""); w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), `"reason":"not_rejected"`) {
		t.Fatalf("lifting a pending request = %d %s, want 409 not_rejected", w.Code, w.Body.String())
	}
	admin.call(e, http.MethodPost, target+"/reject", "")

	before := dumpRows(t, e)
	reader := signedIn(t, e, f, subReader)
	stale := signedIn(t, e, f, subAdmin2)
	for name, w := range map[string]*httptest.ResponseRecorder{
		"member": reader.call(e, http.MethodDelete, target, ""),
		"stale":  stale.call(e, http.MethodDelete, target, ""),
		"origin": admin.callFrom(e, fromElsewhere, http.MethodDelete, target, ""),
		"none":   newBrowser().call(e, http.MethodDelete, target, ""),
	} {
		want := map[string]string{"member": "admin_only", "stale": "reauth_required", "origin": "cross_origin"}[name]
		if name == "none" {
			if w.Code != http.StatusUnauthorized {
				t.Errorf("no session = %d", w.Code)
			}
			continue
		}
		if w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), want) {
			t.Errorf("%s = %d %s, want 403 %s", name, w.Code, w.Body.String(), want)
		}
	}
	if after := dumpRows(t, e); after != before {
		t.Fatalf("a refused lift changed the rows:\n%s\n---\n%s", before, after)
	}

	if w := admin.call(e, http.MethodDelete, target, ""); w.Code != http.StatusNoContent {
		t.Fatalf("lift = %d %s", w.Code, w.Body.String())
	}
	if n := auditCount(t, e, "clear_signup_rejection", subApplicant); n != 1 {
		t.Errorf("clear_signup_rejection rows = %d, want 1", n)
	}
	if w := admin.call(e, http.MethodDelete, target, ""); w.Code != http.StatusNotFound {
		t.Errorf("second lift = %d, want 404", w.Code)
	}
	w := f.visit(e, b, subApplicant, "")
	wantPage(t, w, http.StatusForbidden, txtAsk)
	w = f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	wantPage(t, w, http.StatusForbidden, txtWaiting)
}

// A lift interrupted between its audit row and the delete finishes on retry
// without a second audit row.
func TestSignupApply_interruptedLiftCompletesOnRetry(t *testing.T) {
	e, f := newSignupEnv(t)
	f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	target := "/api/signups/" + subApplicant
	admin.call(e, http.MethodPost, target+"/reject", "")
	heal := failWrites(t, authDBPath(e), "notifications")
	if w := admin.call(e, http.MethodDelete, target, ""); w.Code != http.StatusInternalServerError {
		t.Fatalf("lift with auth.db failing = %d", w.Code)
	}
	if r, _ := requestOf(t, e, subApplicant); r.State != signup.Rejected {
		t.Fatalf("request = %+v, want still rejected", r)
	}
	heal()
	if w := admin.call(e, http.MethodDelete, target, ""); w.Code != http.StatusNoContent {
		t.Fatalf("retried lift = %d %s", w.Code, w.Body.String())
	}
	if n := auditCount(t, e, "clear_signup_rejection", subApplicant); n != 1 {
		t.Errorf("clear_signup_rejection rows = %d, want 1", n)
	}
	if _, ok := requestOf(t, e, subApplicant); ok {
		t.Error("the retried lift left the request")
	}
}

// §4.2: a rejected person added directly is in at once, and once removed may
// ask again; a removed member may always ask again.
func TestSignupApply_directAddThenRemovalOpensTheRequest(t *testing.T) {
	e, f := newSignupEnv(t)
	b := newBrowser()
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", "")
	if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subApplicant+`"}`); w.Code != http.StatusCreated {
		t.Fatalf("add = %d %s", w.Code, w.Body.String())
	}
	if w := f.visit(e, b, subApplicant, ""); w.Code != http.StatusFound || !hasSession(b) {
		t.Fatalf("an added rejected person = %d %s, want in", w.Code, w.Body.String())
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subApplicant, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", w.Code)
	}
	w := b.get(e, "/series/x", htmlPage)
	wantPage(t, w, http.StatusForbidden, txtAsk, "apply=1")
	w = f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	wantPage(t, w, http.StatusForbidden, txtWaiting)
}

// SG-6 / S2: after approval the status check makes a session and the library
// opens; the applicant has one approval notification.
func TestSignupApply_statusCheckAfterApprovalLetsTheApplicantIn(t *testing.T) {
	e, f := newSignupEnv(t)
	b := newBrowser()
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d %s", w.Code, w.Body.String())
	}
	w := f.visit(e, b, subApplicant, "")
	if w.Code != http.StatusFound || w.Header().Get("Location") != "/" || !hasSession(b) {
		t.Fatalf("status check after approval = %d %q", w.Code, w.Header().Get("Location"))
	}
	if st := b.get(e, "/api/auth/status").Body.String(); !strings.Contains(st, `"authenticated":true`) {
		t.Errorf("status = %s", st)
	}
	n := notificationsOf(t, e, b)
	if len(n.Notifications) != 1 || n.Notifications[0].Kind != string(signup.SignupApproved) {
		t.Errorf("applicant notifications = %+v, want one approval", n)
	}
}

// D14 / SG-15: at 50 pending a new apply gets the full page and files nothing.
func TestSignupApply_fullAtFiftyPending(t *testing.T) {
	e, f := newSignupEnv(t)
	for i := range signup.MaxPending {
		if _, _, err := e.srv.oidc.Signups().Submit(t.Context(), "sub-filler-"+strings.Repeat("x", i%3)+string(rune('a'+i%26))+string(rune('a'+i/26)), nil); err != nil {
			t.Fatal(err)
		}
	}
	w := f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	wantPage(t, w, http.StatusServiceUnavailable, txtFull)
	if _, ok := requestOf(t, e, subApplicant); ok {
		t.Error("a full list took the request")
	}
}

// SG-5 / §4.1: the admin list carries a pending applicant's stored profile,
// leaves out what uni-auth did not give, and serves the picture to admins only.
func TestSignupApply_adminListCarriesTheProfile(t *testing.T) {
	e, f := newSignupEnv(t)
	applicantProfiles(f)
	f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	f.visit(e, newBrowser(), subApplicant2, "?apply=1", sameOriginNav)
	admin := signedIn(t, e, f, subAdmin)
	var list map[string]any
	deadline := time.Now().Add(5 * time.Second)
	var entries map[string]map[string]any
	for {
		w := admin.call(e, http.MethodGet, "/api/signups", "")
		if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
			t.Fatal(err)
		}
		entries = map[string]map[string]any{}
		for _, x := range list["signups"].([]any) {
			m := x.(map[string]any)
			entries[m["sub"].(string)] = m
		}
		if _, ok := entries[subApplicant]["avatar_url"]; ok || time.Now().After(deadline) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	a := entries[subApplicant]
	if a["email"] != "applicant@example.test" || a["email_verified"] != true || a["name"] != "신청자 이름" ||
		a["avatar_url"] != "/api/signups/"+subApplicant+"/avatar" {
		t.Errorf("applicant entry = %v", a)
	}
	for _, k := range []string{"email", "email_verified", "name", "avatar_url"} {
		if _, ok := entries[subApplicant2][k]; ok {
			t.Errorf("an applicant uni-auth gave nothing for has %s: %v", k, entries[subApplicant2])
		}
	}
	if w := admin.call(e, http.MethodGet, "/api/signups/"+subApplicant+"/avatar", ""); w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/jpeg" {
		t.Errorf("avatar = %d %q", w.Code, w.Header().Get("Content-Type"))
	}
	if w := admin.call(e, http.MethodGet, "/api/signups/"+subApplicant2+"/avatar", ""); w.Code != http.StatusNotFound {
		t.Errorf("missing avatar = %d", w.Code)
	}
	reader := signedIn(t, e, f, subReader)
	if w := reader.call(e, http.MethodGet, "/api/signups/"+subApplicant+"/avatar", ""); w.Code != http.StatusForbidden {
		t.Errorf("member reading an applicant's picture = %d", w.Code)
	}
	fresh := freshAdmin(t, e, f, subAdmin)
	if w := fresh.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d", w.Code)
	}
	if w := fresh.call(e, http.MethodGet, "/api/signups/"+subApplicant+"/avatar", ""); w.Code != http.StatusNotFound {
		t.Errorf("a decided request's picture = %d, want 404 (members have their own route)", w.Code)
	}
}

// SG-17: the applicant's email and name reach no log line on the whole path.
func TestSignupApply_profileStaysOutOfTheLog(t *testing.T) {
	var logs lockedBuf
	e, f := newSignupEnv(t, withLogger(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))))
	applicantProfiles(f)
	b := newBrowser()
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	f.visit(e, b, subApplicant, "", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	admin.call(e, http.MethodGet, "/api/signups", "")
	admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", "")
	f.visit(e, b, subApplicant, "?apply=1", sameOriginNav)
	admin.call(e, http.MethodDelete, "/api/signups/"+subApplicant, "")
	for _, secret := range []string{"applicant@example.test", "신청자 이름", url.QueryEscape("applicant@example.test")} {
		if strings.Contains(logs.String(), secret) {
			t.Errorf("the log carries %q", secret)
		}
	}
}

func auditCount(t *testing.T, e *env, action, target string) int {
	t.Helper()
	var n int
	if err := rawDB(t, e.user.Path()).QueryRow(`SELECT count(*) FROM member_audit WHERE action = ? AND target = ?`, action, target).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// §4.2 / SG-8 (independent check of 6642182, defect 3): a pending applicant
// added directly is in at once; once removed, the old pending request does
// not come back and a new one notifies the admins again.
func TestSignupApply_pendingAddedDirectlyThenRemovedAsksAfresh(t *testing.T) {
	e, f := newSignupEnv(t)
	f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	before, _ := requestOf(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subApplicant+`","note":"가족"}`); w.Code != http.StatusCreated {
		t.Fatalf("add = %d %s", w.Code, w.Body.String())
	}
	// SG-9: the request the add ended is decided; approving it again changes nothing.
	rows := dumpRows(t, e)
	for _, br := range []*browser{admin, freshAdmin(t, e, f, subAdmin2)} {
		if w := br.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusConflict ||
			!strings.Contains(w.Body.String(), `"reason":"already_decided"`) {
			t.Errorf("approving a request a direct add ended = %d %s, want 409 already_decided", w.Code, w.Body.String())
		}
	}
	if after := dumpRows(t, e); after != rows {
		t.Errorf("a refused approve changed the rows:\n%s\n---\n%s", rows, after)
	}
	b := newBrowser()
	if w := f.visit(e, b, subApplicant, ""); w.Code != http.StatusFound || !hasSession(b) {
		t.Fatalf("an added applicant = %d, want in", w.Code)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subApplicant, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", w.Code)
	}
	w := f.visit(e, newBrowser(), subApplicant, "")
	wantPage(t, w, http.StatusForbidden, txtAsk, `href="/api/auth/oidc/start?apply=1">`+txtApply+`</a>`)
	w = f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	wantPage(t, w, http.StatusForbidden, txtWaiting)
	after, _ := requestOf(t, e, subApplicant)
	if after.State != signup.Pending || after.ID == before.ID {
		t.Errorf("request after re-applying = %+v, want a new pending one (old %d)", after, before.ID)
	}
	if n := countReceived(t, e, subAdmin, subApplicant); n != 2 {
		t.Errorf("admin arrivals = %d, want 2", n)
	}
}

// SG-9 (independent check of c53a057): a direct add that ends a pending
// request and fails on user.db answers 500; once it succeeds on retry, the
// request is decided and approving it again changes nothing.
func TestSignupApply_directAddOfAnApplicantSurvivesAUserDBFailure(t *testing.T) {
	failures := map[string]func(t *testing.T, e *env) func(){
		"members":      func(t *testing.T, e *env) func() { return failWrites(t, e.user.Path(), "members") },
		"member_audit": func(t *testing.T, e *env) func() { return failWrites(t, e.user.Path(), "member_audit") },
		"approve_signup row only": func(t *testing.T, e *env) func() {
			db := rawDB(t, e.user.Path())
			if _, err := db.Exec(`CREATE TRIGGER sgi3_fail_approve BEFORE INSERT ON member_audit WHEN NEW.action = 'approve_signup'
				BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
				t.Fatal(err)
			}
			return func() {
				if _, err := db.Exec(`DROP TRIGGER sgi3_fail_approve`); err != nil {
					t.Fatal(err)
				}
			}
		},
	}
	for name, fail := range failures {
		t.Run(name, func(t *testing.T) {
			e, f := newSignupEnv(t)
			f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
			admin := freshAdmin(t, e, f, subAdmin)
			heal := fail(t, e)
			if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subApplicant+`","note":"가족"}`); w.Code != http.StatusInternalServerError {
				t.Fatalf("add with user.db failing = %d %s", w.Code, w.Body.String())
			}
			if n := memberRows(t, e, subApplicant) + auditCount(t, e, "add", subApplicant) + auditCount(t, e, "approve_signup", subApplicant); n != 0 {
				t.Fatalf("a failed add left %d user.db rows", n)
			}
			heal()
			if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subApplicant+`","note":"가족"}`); w.Code != http.StatusCreated {
				t.Fatalf("retried add = %d %s", w.Code, w.Body.String())
			}
			rows := dumpRows(t, e)
			for _, br := range []*browser{admin, freshAdmin(t, e, f, subAdmin2)} {
				if w := br.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusConflict {
					t.Errorf("approving after the retried add = %d %s, want 409", w.Code, w.Body.String())
				}
			}
			if after := dumpRows(t, e); after != rows {
				t.Errorf("a refused approve changed the rows:\n%s\n---\n%s", rows, after)
			}
			if n := auditCount(t, e, "approve_signup", subApplicant); n != 1 {
				t.Errorf("approve_signup rows = %d, want 1", n)
			}
			if n := auditCount(t, e, "add", subApplicant); n != 1 {
				t.Errorf("add rows = %d, want 1", n)
			}
		})
	}
}

// Re-adding a member removed after an approval writes no second record of
// that old approval.
func TestSignupApply_readdingAnApprovedMemberAddsNoApprovalRow(t *testing.T) {
	e, f := newSignupEnv(t)
	f.visit(e, newBrowser(), subApplicant, "?apply=1", sameOriginNav)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d", w.Code)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subApplicant, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", w.Code)
	}
	if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subApplicant+`"}`); w.Code != http.StatusCreated {
		t.Fatalf("re-add = %d %s", w.Code, w.Body.String())
	}
	if n := auditCount(t, e, "approve_signup", subApplicant); n != 0 {
		t.Errorf("approve_signup rows = %d, want 0 (the approval's add row records it)", n)
	}
}
