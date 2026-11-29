package httpapi

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"shelf/internal/auth/oidc/oidctest"
	"shelf/internal/auth/signup"
	"shelf/internal/userdata"
)

const (
	subAdmin2     = "sub-admin-0002"
	subApplicant  = "sub-applicant-0001"
	subApplicant2 = "sub-applicant-0002"
	foreignOrigin = "https://neighbour.library.test"
)

// newSignupEnv is an oidc server with signup requests on and two configured
// administrators.
func newSignupEnv(t *testing.T, opts ...envOption) (*env, *oidcFixture) {
	t.Helper()
	f := newOIDCFixture(t)
	on := true
	f.signups = &on
	f.allow = append(f.allow, subAdmin2)
	f.admin = append(f.admin, subAdmin2)
	f.scopes = []string{"openid", "email", "profile"}
	f.pictureHosts = []string{"127.0.0.1"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.RegisteredScopes = []string{"openid", "offline_access", "email", "profile"}
	})
	return newEnv(t, append([]envOption{withStatic(), withOIDC(f)}, opts...)...), f
}

// submit files sub's request the way the later callback branch will: through
// the store, announcing it to both administrators.
func submit(t *testing.T, e *env, sub string) {
	t.Helper()
	if _, _, err := e.srv.oidc.Signups().Submit(t.Context(), sub, []string{subAdmin, subAdmin2}); err != nil {
		t.Fatalf("submitting %s: %v", sub, err)
	}
}

func signedIn(t *testing.T, e *env, f *oidcFixture, sub string) *browser {
	t.Helper()
	b := newBrowser()
	f.login(e, b, sub)
	return b
}

func freshAdmin(t *testing.T, e *env, f *oidcFixture, sub string) *browser {
	t.Helper()
	b := signedIn(t, e, f, sub)
	if w := f.reauth(e, b, sub); w.Code != http.StatusFound {
		t.Fatalf("reauth %s = %d", sub, w.Code)
	}
	return b
}

func fromElsewhere(r *http.Request) { r.Header.Set("Origin", foreignOrigin) }

// callFrom is browser.call with the request's origin replaced.
func (b *browser) callFrom(e *env, origin func(*http.Request), method, target, body string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do(method, target, strings.NewReader(body), b.send, origin,
		func(r *http.Request) { r.Header.Set("Content-Type", "application/json") })
}

// signupRoutes is every route of amendment A-23, with a body that would pass
// its decoder.
func signupRoutes(sub string, id int64) []struct{ method, target, body string } {
	n := strconv.FormatInt(id, 10)
	return []struct{ method, target, body string }{
		{http.MethodGet, "/api/signups", ""},
		{http.MethodPost, "/api/signups/" + sub + "/approve", ""},
		{http.MethodPost, "/api/signups/" + sub + "/reject", ""},
		{http.MethodGet, "/api/notifications", ""},
		{http.MethodPost, "/api/notifications/seen", `{"up_to":` + n + `}`},
		{http.MethodDelete, "/api/notifications/" + n, ""},
	}
}

func rawDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func authDBPath(e *env) string { return filepath.Join(e.cfg.Storage.DataDir, "auth.db") }

// dumpRows prints every row of the four tables the endpoints may write, so a
// refused request can be shown to have changed nothing in either file.
func dumpRows(t *testing.T, e *env) string {
	t.Helper()
	var out strings.Builder
	for _, src := range []struct {
		path   string
		tables []string
	}{
		{authDBPath(e), []string{"signup_requests", "notifications"}},
		{e.user.Path(), []string{"members", "member_audit"}},
	} {
		db := rawDB(t, src.path)
		for _, table := range src.tables {
			rows, err := db.Query(`SELECT * FROM ` + table + ` ORDER BY rowid`)
			if err != nil {
				t.Fatalf("dumping %s: %v", table, err)
			}
			cols, _ := rows.Columns()
			for rows.Next() {
				vals := make([]any, len(cols))
				ptrs := make([]any, len(cols))
				for i := range vals {
					ptrs[i] = &vals[i]
				}
				if err := rows.Scan(ptrs...); err != nil {
					t.Fatal(err)
				}
				fmt.Fprintf(&out, "%s %v\n", table, vals)
			}
			_ = rows.Close()
		}
	}
	return out.String()
}

func notificationsOf(t *testing.T, e *env, b *browser) NotificationsResponse {
	t.Helper()
	return decodeBody[NotificationsResponse](t, b.get(e, "/api/notifications"), http.StatusOK)
}

func signupsOf(t *testing.T, e *env, b *browser) []SignupEntry {
	t.Helper()
	return decodeBody[SignupsResponse](t, b.get(e, "/api/signups"), http.StatusOK).Signups
}

func auditActions(t *testing.T, e *env, action string) []userdata.AuditEntry {
	t.Helper()
	all, err := e.user.ListAudit(t.Context(), 1000)
	if err != nil {
		t.Fatal(err)
	}
	var out []userdata.AuditEntry
	for _, a := range all {
		if a.Action == action {
			out = append(out, a)
		}
	}
	return out
}

func memberRows(t *testing.T, e *env, sub string) int {
	t.Helper()
	rows, err := e.user.ListMembers(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, m := range rows {
		if m.Sub == sub {
			n++
		}
	}
	return n
}

func resultNotes(t *testing.T, e *env, sub string, kind signup.Kind) int {
	t.Helper()
	ns, _, err := e.srv.oidc.Signups().Notifications(t.Context(), sub)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, x := range ns {
		if x.Kind == kind {
			n++
		}
	}
	return n
}

func restartOIDC(t *testing.T, e *env, f *oidcFixture) {
	t.Helper()
	if err := e.srv.oidc.Close(); err != nil {
		t.Fatal(err)
	}
	user, now := f.attach(e)
	svc, err := buildOIDC(e.cfg, user, discard(), now)
	if err != nil {
		t.Fatal(err)
	}
	e.srv.oidc = svc
}

// SGI-2 criterion 1 and route rule 사: an oidc server without the key, or
// with it false, answers 404 signup_disabled on every route, admin or not,
// and grows no table.
func TestSignups_switchedOffAnswersSignupDisabled(t *testing.T) {
	for name, val := range map[string]*bool{"absent": nil, "false": new(bool)} {
		t.Run(name, func(t *testing.T) {
			f := newOIDCFixture(t)
			f.signups = val
			e := newEnv(t, withStatic(), withOIDC(f))
			admin := freshAdmin(t, e, f, subAdmin)
			reader := signedIn(t, e, f, subReader)
			for _, rt := range signupRoutes(subApplicant, 1) {
				for who, b := range map[string]*browser{"admin": admin, "reader": reader} {
					w := b.call(e, rt.method, rt.target, rt.body)
					if w.Code != http.StatusNotFound || !strings.Contains(w.Body.String(), `"reason":"signup_disabled"`) {
						t.Errorf("%s %s %s = %d %s, want 404 signup_disabled", who, rt.method, rt.target, w.Code, w.Body.String())
					}
				}
			}
			var n int
			if err := rawDB(t, authDBPath(e)).QueryRow(`SELECT count(*) FROM sqlite_master
				WHERE name IN ('signup_requests', 'notifications')`).Scan(&n); err != nil || n != 0 {
				t.Fatalf("signup tables with the key off: n=%d err %v", n, err)
			}
		})
	}
}

// Route rule 사 for the other modes: the answer `/api/members` gives there.
func TestSignups_otherModesAnswerAsMembersDoes(t *testing.T) {
	pw := newEnv(t, withPassword("hunter2"))
	cookie := withCookie(loginCookie(t, pw, "hunter2"))
	for name, c := range map[string]struct {
		e    *env
		auth func(*http.Request)
	}{"none": {newEnv(t), func(*http.Request) {}}, "password": {pw, cookie}} {
		for _, rt := range signupRoutes(subApplicant, 1) {
			refPath := "/api/members"
			if rt.method == http.MethodDelete {
				refPath = "/api/members/" + subApplicant
			}
			ref := c.e.do(rt.method, refPath, nil, c.auth)
			w := c.e.do(rt.method, rt.target, strings.NewReader(rt.body), c.auth)
			want := strings.ReplaceAll(ref.Body.String(), refPath, rt.target)
			if ref.Code != http.StatusNotFound || w.Code != ref.Code || w.Body.String() != want {
				t.Errorf("%s %s %s = %d %s, want /api/members's %d %s", name, rt.method, rt.target, w.Code, w.Body.String(), ref.Code, want)
			}
		}
	}
}

// SGI-2 criterion 1: with the key off, the three bodies the screens read are
// byte for byte what the server sent before amendment A-23. The files under
// testdata/signup_off were recorded by the same requests on the tree before
// A-23 (b51fe65), untagged and with -tags noavif (and "noavif nopdf", which
// matched noavif), and are never regenerated by -update.
func TestSignups_switchedOffKeepsTheOldBodies(t *testing.T) {
	f := newOIDCFixture(t)
	e := newEnv(t, withStatic(), withOIDC(f))
	admin := freshAdmin(t, e, f, subAdmin)
	for _, p := range []string{"auth_status", "members", "settings"} {
		w := admin.get(e, "/api/"+strings.ReplaceAll(p, "_", "/"))
		if w.Code != http.StatusOK {
			t.Fatalf("%s = %d", p, w.Code)
		}
		got := e.redact(w.Body.Bytes())
		want, err := readSignupOff(p)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s changed with the key off:\n got %s\nwant %s", p, got, want)
		}
	}
}

// SGI-2 criterion 2: nothing of A-23 answers without a session, and the list
// of what does is still E-74 §2.18's.
func TestSignups_everyRouteNeedsASession(t *testing.T) {
	e, _ := newSignupEnv(t)
	submit(t, e, subApplicant)
	anon := newBrowser()
	for _, rt := range signupRoutes(subApplicant, 1) {
		w := anon.call(e, rt.method, rt.target, rt.body)
		errorBody(t, w, http.StatusUnauthorized, CodeUnauthorized)
		if oidcExempt(rt.target) {
			t.Errorf("%s is exempt from the session check", rt.target)
		}
	}
	for _, p := range []string{
		"/api/health", "/api/auth/status", "/api/auth/login", "/api/auth/logout",
		"/api/auth/oidc/start", "/api/auth/oidc/callback", "/api/auth/oidc/end-session",
	} {
		if !oidcExempt(p) {
			t.Errorf("%s stopped being exempt", p)
		}
	}
}

// SGI-2 criterion 3: a member who is not an admin, an admin past the
// re-authentication window and a request from another origin change neither
// file.
func TestSignups_refusedCallersChangeNothing(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	before := dumpRows(t, e)

	reader := signedIn(t, e, f, subReader)
	for _, rt := range signupRoutes(subApplicant, 1)[:3] {
		wantReason(t, reader.call(e, rt.method, rt.target, rt.body), http.StatusForbidden, CodeForbidden, "admin_only")
	}
	stale := signedIn(t, e, f, subAdmin)
	for _, rt := range signupRoutes(subApplicant, 1)[1:3] {
		wantReason(t, stale.call(e, rt.method, rt.target, rt.body), http.StatusForbidden, CodeForbidden, "reauth_required")
	}
	if got := signupsOf(t, e, stale); len(got) != 1 {
		t.Fatalf("an admin without re-authentication should still read the list: %+v", got)
	}
	fresh := freshAdmin(t, e, f, subAdmin)
	mine := notificationsOf(t, e, fresh).Notifications[0].ID
	for _, rt := range signupRoutes(subApplicant, mine)[1:] {
		if rt.method == http.MethodGet {
			continue
		}
		wantReason(t, fresh.callFrom(e, fromElsewhere, rt.method, rt.target, rt.body), http.StatusForbidden, CodeForbidden, "cross_origin")
	}
	if after := dumpRows(t, e); after != before {
		t.Fatalf("a refused request changed the databases:\nbefore %s\nafter  %s", before, after)
	}
}

// SGI-2 criterion 4.
func TestSignups_approveMakesAPlainMemberAndTellsTheApplicant(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)

	got := decodeBody[SignupEntry](t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusOK)
	want := SignupEntry{Sub: subApplicant, State: "approved", RequestedAt: fixedNow.Unix(), DecidedAt: f.now().Unix(), DecidedBy: subAdmin}
	if got != want {
		t.Fatalf("approve = %+v, want %+v", got, want)
	}
	if m, a, err := e.user.MemberRole(t.Context(), subApplicant); err != nil || !m || a {
		t.Fatalf("applicant = member %v admin %v err %v, want a plain member", m, a, err)
	}
	adds := auditActions(t, e, "add")
	if len(adds) != 1 || adds[0].Actor != subAdmin || adds[0].Target != subApplicant || adds[0].Detail != fmt.Sprintf("signup:1:%d", fixedNow.Unix()) {
		t.Fatalf("add audit = %+v, want one add of the applicant by the admin, detail the request key", adds)
	}
	if list := signupsOf(t, e, admin); len(list) != 1 || list[0] != want {
		t.Fatalf("GET /api/signups = %+v, want the decided request", list)
	}

	applicant := signedIn(t, e, f, subApplicant)
	if w := applicant.get(e, "/api/books/"+e.bookZipID); w.Code != http.StatusOK {
		t.Fatalf("the approved sub's /api/books/{bid} = %d", w.Code)
	}
	ns := notificationsOf(t, e, applicant)
	if len(ns.Notifications) != 1 || ns.Notifications[0].Kind != "signup_approved" || ns.Notifications[0].Sub != subApplicant ||
		ns.Notifications[0].RequestStatus != "" || ns.Unread != 1 {
		t.Fatalf("applicant's notifications = %+v, want one unread signup_approved", ns)
	}
}

// SGI-2 criterion 5.
func TestSignups_rejectRecordsItAndCarriesNoProfile(t *testing.T) {
	var logs bytes.Buffer
	const email, name = "applicant.private@mail.test", "신청자실명"
	f := newOIDCFixture(t)
	on := true
	f.signups, f.scopes = &on, []string{"openid", "email", "profile"}
	f.prov.Update(func(s *oidctest.Settings) {
		s.Profiles = map[string]oidctest.UserProfile{
			subApplicant: {Email: email, EmailVerified: true, Name: name},
			subAdmin:     {Email: "admin.private@mail.test", Name: "관리자실명"},
		}
	})
	e := newEnv(t, withStatic(), withOIDC(f), withLogger(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))))
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)

	w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", "")
	got := decodeBody[SignupEntry](t, w, http.StatusOK)
	if got.State != "rejected" || got.DecidedBy != subAdmin || got.DecidedAt != f.now().Unix() {
		t.Fatalf("reject = %+v", got)
	}
	if n := memberRows(t, e, subApplicant); n != 0 {
		t.Fatalf("a rejected sub has %d member rows", n)
	}
	rej := auditActions(t, e, "reject_signup")
	if len(rej) != 1 || rej[0].Actor != subAdmin || rej[0].Target != subApplicant || !strings.HasPrefix(rej[0].Detail, "signup:") {
		t.Fatalf("reject audit = %+v", rej)
	}
	if n := resultNotes(t, e, subApplicant, signup.SignupRejected); n != 1 {
		t.Fatalf("applicant has %d signup_rejected notifications, want 1", n)
	}
	seen := w.Body.String() + admin.get(e, "/api/signups").Body.String() + admin.get(e, "/api/members").Body.String() +
		admin.get(e, "/api/notifications").Body.String() + fmt.Sprint(auditActions(t, e, "reject_signup")) + logs.String()
	for _, secret := range []string{email, name, "admin.private@mail.test", "관리자실명"} {
		if strings.Contains(seen, secret) {
			t.Errorf("%q reached a response, the audit or the log", secret)
		}
	}
}

// SGI-2 criterion 6.
func TestSignups_decidedOrUnknownRequestsAreRefusedUnchanged(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d %s", w.Code, w.Body.String())
	}
	before := dumpRows(t, e)
	for _, verb := range []string{"approve", "reject"} {
		wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/"+verb, ""), http.StatusConflict, CodeConflict, "already_decided")
		errorBody(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant2+"/"+verb, ""), http.StatusNotFound, CodeNotFound)
	}
	if after := dumpRows(t, e); after != before {
		t.Fatalf("a refused decision changed the databases:\nbefore %s\nafter  %s", before, after)
	}
}

func TestSignups_concurrentApprovalsMakeOneMember(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	const n = 12
	codes := make([]int, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i] = e.do(http.MethodPost, "/api/signups/"+subApplicant+"/approve", nil, admin.send, sameSite).Code
		}()
	}
	wg.Wait()
	ok := 0
	for _, c := range codes {
		switch c {
		case http.StatusOK:
			ok++
		case http.StatusConflict:
		default:
			t.Fatalf("a concurrent approve answered %d", c)
		}
	}
	if ok != 1 || memberRows(t, e, subApplicant) != 1 || len(auditActions(t, e, "add")) != 1 ||
		resultNotes(t, e, subApplicant, signup.SignupApproved) != 1 {
		t.Fatalf("after %d approvals: %d succeeded, %d member rows, %d add rows, %d approved notifications",
			n, ok, memberRows(t, e, subApplicant), len(auditActions(t, e, "add")), resultNotes(t, e, subApplicant, signup.SignupApproved))
	}
}

// failWrites makes every write of table in the file at path fail until the
// returned function runs: a stand-in for a disk or lock failure on one of the
// two files, injected from outside the server.
func failWrites(t *testing.T, path, table string) func() {
	t.Helper()
	db := rawDB(t, path)
	for _, op := range []string{"INSERT", "UPDATE"} {
		if _, err := db.Exec(`CREATE TRIGGER sgi2_fail_` + op + ` BEFORE ` + op + ` ON ` + table +
			` BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
			t.Fatal(err)
		}
	}
	return func() {
		t.Helper()
		for _, op := range []string{"INSERT", "UPDATE"} {
			if _, err := db.Exec(`DROP TRIGGER sgi2_fail_` + op); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// SGI-2 criterion 7 and the independent check of 4ace486: a decision spans
// two files. auth.db takes it first; whichever write fails, the decision the
// list shows is the one that stands, no other decision can follow it, and
// sending the same decision again completes the user.db half exactly once.
func TestSignups_approveSurvivesAFailureOnEitherFile(t *testing.T) {
	endState := func(t *testing.T, e *env, admin *browser) {
		t.Helper()
		if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
			t.Fatalf("the repeated approve = %d %s", w.Code, w.Body.String())
		}
		list := signupsOf(t, e, admin)
		if memberRows(t, e, subApplicant) != 1 || len(auditActions(t, e, "add")) != 1 || len(list) != 1 ||
			list[0].State != "approved" || resultNotes(t, e, subApplicant, signup.SignupApproved) != 1 {
			t.Fatalf("end state: %d member rows, %d add rows, list %+v, %d approved notifications",
				memberRows(t, e, subApplicant), len(auditActions(t, e, "add")), list, resultNotes(t, e, subApplicant, signup.SignupApproved))
		}
		wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusConflict, CodeConflict, "already_decided")
		if len(auditActions(t, e, "add")) != 1 {
			t.Fatal("an approve after the end state wrote another add")
		}
	}

	t.Run("auth.db fails first", func(t *testing.T) {
		e, f := newSignupEnv(t)
		submit(t, e, subApplicant)
		admin := freshAdmin(t, e, f, subAdmin)
		before := dumpRows(t, e)
		heal := failWrites(t, authDBPath(e), "signup_requests")
		errorBody(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusInternalServerError, CodeInternal)
		heal()
		if after := dumpRows(t, e); after != before {
			t.Fatalf("a failed auth.db write left a change:\nbefore %s\nafter  %s", before, after)
		}
		endState(t, e, admin)
	})

	t.Run("user.db fails after auth.db", func(t *testing.T) {
		e, f := newSignupEnv(t)
		submit(t, e, subApplicant)
		admin := freshAdmin(t, e, f, subAdmin)
		heal := failWrites(t, e.user.Path(), "members")
		errorBody(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusInternalServerError, CodeInternal)

		// What the half-done approve looks like: approved, not yet a member,
		// and no reject can follow it.
		if list := signupsOf(t, e, admin); len(list) != 1 || list[0].State != "approved" {
			t.Fatalf("the half-done request reads %+v, want approved", list)
		}
		wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""), http.StatusConflict, CodeConflict, "already_decided")
		guest := newBrowser()
		cb := f.prov.Authorize(t, f.start(e, guest, ""), subApplicant)
		if w := guest.get(e, cb, htmlPage); w.Code != http.StatusForbidden {
			t.Fatalf("the half-approved sub's login = %d, want 403 until the approve completes", w.Code)
		}
		errorBody(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusInternalServerError, CodeInternal)
		heal()
		if memberRows(t, e, subApplicant) != 0 || len(auditActions(t, e, "reject_signup")) != 0 {
			t.Fatal("the failed writes left a member or a rejection")
		}
		endState(t, e, admin)
		applicant := signedIn(t, e, f, subApplicant)
		if w := applicant.get(e, "/api/books/"+e.bookZipID); w.Code != http.StatusOK {
			t.Fatalf("the completed member's /api/books/{bid} = %d", w.Code)
		}
	})
}

// A reject whose audit write failed is completed by the same reject, once.
func TestSignups_rejectSurvivesAnAuditFailure(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	heal := failWrites(t, e.user.Path(), "member_audit")
	errorBody(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""), http.StatusInternalServerError, CodeInternal)
	if list := signupsOf(t, e, admin); len(list) != 1 || list[0].State != "rejected" {
		t.Fatalf("the half-done reject reads %+v, want rejected", list)
	}
	wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusConflict, CodeConflict, "already_decided")
	heal()
	got := decodeBody[SignupEntry](t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""), http.StatusOK)
	if got.State != "rejected" || got.DecidedBy != subAdmin {
		t.Fatalf("the completing reject = %+v", got)
	}
	wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""), http.StatusConflict, CodeConflict, "already_decided")
	if n := len(auditActions(t, e, "reject_signup")); n != 1 || memberRows(t, e, subApplicant) != 0 ||
		resultNotes(t, e, subApplicant, signup.SignupRejected) != 1 {
		t.Fatalf("after the retry: %d reject rows, %d member rows, %d rejected notifications, want 1, 0, 1",
			n, memberRows(t, e, subApplicant), resultNotes(t, e, subApplicant, signup.SignupRejected))
	}
}

// An approved member an admin later removed is not brought back by
// approving the old request again.
func TestSignups_approvingAgainDoesNotUndoARemoval(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d", w.Code)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subApplicant, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", w.Code)
	}
	wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusConflict, CodeConflict, "already_decided")
	if memberRows(t, e, subApplicant) != 0 || len(auditActions(t, e, "add")) != 1 {
		t.Fatal("approving the old request again re-added a removed member")
	}
}

// SGI-2 criterion 8: approving someone who is already a member changes no
// member row and records the decision as approve_signup.
func TestSignups_approvingAnExistingMemberAddsNothing(t *testing.T) {
	e, f := newSignupEnv(t)
	admin := freshAdmin(t, e, f, subAdmin)
	addMember(t, e, admin, subApplicant)
	submit(t, e, subApplicant)
	submit(t, e, subReader) // named in allowed_subs
	for _, sub := range []string{subApplicant, subReader} {
		got := decodeBody[SignupEntry](t, admin.call(e, http.MethodPost, "/api/signups/"+sub+"/approve", ""), http.StatusOK)
		if got.State != "approved" {
			t.Fatalf("approving the member %s = %+v", sub, got)
		}
	}
	if memberRows(t, e, subApplicant) != 1 || memberRows(t, e, subReader) != 0 {
		t.Fatal("approving an existing member changed the members table")
	}
	if adds := auditActions(t, e, "add"); len(adds) != 1 || adds[0].Detail != "가족" {
		t.Fatalf("add audit = %+v, want only the manual add", adds)
	}
	if marks := auditActions(t, e, "approve_signup"); len(marks) != 2 || marks[0].Actor != subAdmin || marks[1].Actor != subAdmin ||
		!strings.HasPrefix(marks[0].Detail, "signup:") || !strings.HasPrefix(marks[1].Detail, "signup:") {
		t.Fatalf("approve_signup audit = %+v, want one per approval, by the admin, with the request key", marks)
	}
	for _, sub := range []string{subApplicant, subReader} {
		wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+sub+"/approve", ""), http.StatusConflict, CodeConflict, "already_decided")
	}
}

// SGI-2 criteria 9 and 10.
func TestNotifications_ownRowsOnlyAndTheyOutliveARestart(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	a := freshAdmin(t, e, f, subAdmin)
	b := signedIn(t, e, f, subAdmin2)

	na, nb := notificationsOf(t, e, a), notificationsOf(t, e, b)
	if len(na.Notifications) != 1 || len(nb.Notifications) != 1 || na.Unread != 1 || nb.Unread != 1 {
		t.Fatalf("each admin should hold one unread notification: A %+v, B %+v", na, nb)
	}
	idA, idB := na.Notifications[0].ID, nb.Notifications[0].ID
	if idA == idB || na.Notifications[0].Kind != "signup_received" || na.Notifications[0].Sub != subApplicant ||
		na.Notifications[0].RequestStatus != "pending" || na.Notifications[0].Seen {
		t.Fatalf("A's notification = %+v (B's id %d)", na.Notifications[0], idB)
	}
	if reader := signedIn(t, e, f, subReader); len(notificationsOf(t, e, reader).Notifications) != 0 {
		t.Fatal("a third user sees the admins' notifications")
	}

	before := dumpRows(t, e)
	errorBody(t, a.call(e, http.MethodPost, "/api/notifications/seen", fmt.Sprintf(`{"up_to":%d}`, idB)), http.StatusNotFound, CodeNotFound)
	errorBody(t, a.call(e, http.MethodDelete, fmt.Sprintf("/api/notifications/%d", idB), ""), http.StatusNotFound, CodeNotFound)
	errorBody(t, a.call(e, http.MethodDelete, "/api/notifications/987654", ""), http.StatusNotFound, CodeNotFound)
	if after := dumpRows(t, e); after != before {
		t.Fatalf("touching another user's notification changed the databases:\nbefore %s\nafter  %s", before, after)
	}

	submit(t, e, subApplicant2)
	na = notificationsOf(t, e, a)
	if len(na.Notifications) != 2 || na.Unread != 2 || na.Notifications[0].Sub != subApplicant2 {
		t.Fatalf("A after a second request = %+v, want two unread, newest first", na)
	}
	second := na.Notifications[0].ID
	if w := a.call(e, http.MethodDelete, fmt.Sprintf("/api/notifications/%d", idA), ""); w.Code != http.StatusNoContent {
		t.Fatalf("hide = %d %s", w.Code, w.Body.String())
	}
	if w := a.call(e, http.MethodPost, "/api/notifications/seen", fmt.Sprintf(`{"up_to":%d}`, second)); w.Code != http.StatusNoContent {
		t.Fatalf("seen = %d %s", w.Code, w.Body.String())
	}
	check := func(when string) {
		t.Helper()
		na := notificationsOf(t, e, a)
		if len(na.Notifications) != 1 || na.Notifications[0].ID != second || !na.Notifications[0].Seen || na.Unread != 0 {
			t.Fatalf("%s: A = %+v, want only the second notification, seen, unread 0", when, na)
		}
		nb := notificationsOf(t, e, b)
		if len(nb.Notifications) != 2 || nb.Unread != 2 || nb.Notifications[1].ID != idB || nb.Notifications[1].RequestStatus != "pending" {
			t.Fatalf("%s: B = %+v, want both notifications unread and the first still pending", when, nb)
		}
	}
	check("before the restart")
	restartOIDC(t, e, f)
	check("after the restart")

	// A decides; B's notification of it reads decided and leaves the count.
	decided := f.now().Unix()
	if w := a.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d %s", w.Code, w.Body.String())
	}
	nb = notificationsOf(t, e, b)
	first := nb.Notifications[1]
	if first.RequestStatus != "decided" || first.Action != "approved" || first.DecidedBy != subAdmin || first.DecidedAt != decided || nb.Unread != 1 {
		t.Fatalf("B after A's approve = %+v (unread %d), want decided by A and one unread", first, nb.Unread)
	}

	// The second request expires; B's notification of it reads gone.
	f.advance(signup.PendingTTL)
	if _, err := e.srv.oidc.Signups().Sweep(t.Context()); err != nil {
		t.Fatal(err)
	}
	b = signedIn(t, e, f, subAdmin2)
	nb = notificationsOf(t, e, b)
	if nb.Notifications[0].RequestStatus != "gone" || nb.Unread != 0 {
		t.Fatalf("B after the expiry = %+v, want the expired request gone and nothing unread", nb)
	}
	if w := b.call(e, http.MethodPost, "/api/notifications/seen", fmt.Sprintf(`{"up_to":%d}`, nb.Notifications[0].ID)); w.Code != http.StatusNoContent {
		t.Fatalf("seen = %d", w.Code)
	}
	for _, n := range notificationsOf(t, e, b).Notifications {
		if !n.Seen {
			t.Fatalf("B's %d is unseen after seen up to the newest", n.ID)
		}
	}
}

// SGI-2 criterion 11.
func TestSignups_inputIsParsedAtTheEdge(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	before := dumpRows(t, e)
	cases := []struct{ method, target, body string }{
		{http.MethodDelete, "/api/notifications/abc", ""},
		{http.MethodDelete, "/api/notifications/-1", ""},
		{http.MethodDelete, "/api/notifications/0", ""},
		{http.MethodDelete, "/api/notifications/99999999999999999999", ""},
		{http.MethodDelete, "/api/notifications/1.5", ""},
		{http.MethodPost, "/api/notifications/seen", ""},
		{http.MethodPost, "/api/notifications/seen", `{}`},
		{http.MethodPost, "/api/notifications/seen", `{"up_to":"1"}`},
		{http.MethodPost, "/api/notifications/seen", `{"up_to":-1}`},
		{http.MethodPost, "/api/notifications/seen", `{"up_to":0}`},
		{http.MethodPost, "/api/notifications/seen", `{"up_to":1,"all":true}`},
		{http.MethodPost, "/api/notifications/seen", `{"up_to":1}{"up_to":2}`},
		{http.MethodPost, "/api/signups/" + strings.Repeat("s", userdata.MaxSubLen+1) + "/approve", ""},
		{http.MethodPost, "/api/signups/bad%20sub/reject", ""},
	}
	for _, c := range cases {
		w := admin.call(e, c.method, c.target, c.body)
		if w.Code != http.StatusBadRequest && w.Code != http.StatusNotFound {
			t.Errorf("%s %s %q = %d %s, want 400 or 404", c.method, c.target, c.body, w.Code, w.Body.String())
		}
	}
	if after := dumpRows(t, e); after != before {
		t.Fatalf("a malformed request changed the databases:\nbefore %s\nafter  %s", before, after)
	}
	for _, p := range []string{"/api/signups", "/api/notifications"} {
		if cc := admin.get(e, p).Header().Get("Cache-Control"); !strings.Contains(cc, "private") {
			t.Errorf("%s Cache-Control = %q, want private", p, cc)
		}
	}
}

// The contract instances contractcheck compares with types.ts.
func TestGolden_signupsAndNotifications(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	f.advance(time.Hour)
	submit(t, e, subApplicant2)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""); w.Code != http.StatusOK {
		t.Fatalf("reject = %d", w.Code)
	}
	assertGolden(t, "signups", admin.get(e, "/api/signups").Body.Bytes())
	var ns NotificationsResponse
	w := admin.get(e, "/api/notifications")
	if err := json.Unmarshal(w.Body.Bytes(), &ns); err != nil || len(ns.Notifications) != 2 {
		t.Fatalf("notifications = %s", w.Body.String())
	}
	assertGolden(t, "notifications", w.Body.Bytes())
}

// readSignupOff reads a body recorded before A-23 with this build's tags. Only
// settings differs between tag sets (avif_enabled), so only it has a variant.
func readSignupOff(name string) ([]byte, error) {
	if name == "settings" {
		name += signupOffBuild
	}
	return os.ReadFile(filepath.Join("testdata", "signup_off", name+".json"))
}

// A rejected request is decided too: approving it afterwards adds no member.
func TestSignups_approvingARejectedRequestAddsNoMember(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	if w := admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""); w.Code != http.StatusOK {
		t.Fatalf("reject = %d", w.Code)
	}
	before := dumpRows(t, e)
	wantReason(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/approve", ""), http.StatusConflict, CodeConflict, "already_decided")
	if after := dumpRows(t, e); after != before || memberRows(t, e, subApplicant) != 0 {
		t.Fatalf("approving a rejected request changed the databases:\nbefore %s\nafter  %s", before, after)
	}
}

// GET /api/signups: every pending request, then the newest 100 decided ones.
func TestSignups_listShowsEveryPendingAndTheNewestHundredDecided(t *testing.T) {
	e, f := newSignupEnv(t)
	st := e.srv.oidc.Signups()
	const decided = decidedSignupsShown + 2
	for i := range decided {
		sub := fmt.Sprintf("sub-old-%04d", i)
		submit(t, e, sub)
		if _, err := st.Reject(t.Context(), sub, subAdmin); err != nil {
			t.Fatal(err)
		}
		f.advance(time.Second)
	}
	submit(t, e, subApplicant)
	list := signupsOf(t, e, signedIn(t, e, f, subAdmin))
	if len(list) != 1+decidedSignupsShown || list[0].Sub != subApplicant || list[0].State != "pending" {
		t.Fatalf("list has %d entries starting %+v, want the pending one then %d decided", len(list), list[0], decidedSignupsShown)
	}
	if last := list[len(list)-1].Sub; last != fmt.Sprintf("sub-old-%04d", decided-decidedSignupsShown) {
		t.Fatalf("the oldest decided entry shown is %s, want the newest %d only", last, decidedSignupsShown)
	}
}

// Approve and reject of one request at once: one of them wins and the
// members table agrees with it.
func TestSignups_approveAndRejectAtOnceAgreeWithTheMembers(t *testing.T) {
	e, f := newSignupEnv(t)
	admin := freshAdmin(t, e, f, subAdmin)
	for i := range 40 {
		sub := fmt.Sprintf("sub-race-%04d", i)
		submit(t, e, sub)
		var wg sync.WaitGroup
		for _, verb := range []string{"approve", "reject"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				e.do(http.MethodPost, "/api/signups/"+sub+"/"+verb, nil, admin.send, sameSite)
			}()
		}
		wg.Wait()
		q, ok, err := e.srv.oidc.Signups().Get(t.Context(), sub)
		if err != nil || !ok {
			t.Fatalf("%s: %v %v", sub, ok, err)
		}
		if member := memberRows(t, e, sub) == 1; member != (q.State == signup.Approved) {
			t.Fatalf("%s: request %s but member %v", sub, q.State, member)
		}
	}
}

// Retries completing one half-done reject at once write its audit row once.
func TestSignups_concurrentRetriesCompleteARejectOnce(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subApplicant)
	admin := freshAdmin(t, e, f, subAdmin)
	heal := failWrites(t, e.user.Path(), "member_audit")
	errorBody(t, admin.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/reject", ""), http.StatusInternalServerError, CodeInternal)
	heal()
	var wg sync.WaitGroup
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e.do(http.MethodPost, "/api/signups/"+subApplicant+"/reject", nil, admin.send, sameSite)
		}()
	}
	wg.Wait()
	if n := len(auditActions(t, e, "reject_signup")); n != 1 {
		t.Fatalf("%d reject_signup rows after concurrent retries, want 1", n)
	}
}

// signupModel is the rule of arch §7.12 (A-23) for one request, written
// independently of the handlers: auth.db takes the decision first, user.db
// its half second, a later call of the same decision completes a missing half
// as the recorded decision, and anything else on a decided request is 409.
type signupModel struct {
	state         string // pending | approved | rejected
	decider       string
	half          bool // the user.db half was written
	member        bool // a row in the members table
	approvedAdded bool // the approval's half added the member (an add row)
}

func (m *signupModel) decide(by, to, fail string) int {
	switch {
	case m.state == "pending":
		if fail == "auth.db decision" {
			return http.StatusInternalServerError
		}
		m.state, m.decider = to, by
	case m.state != to || m.half:
		return http.StatusConflict
	}
	// An approval of anyone not named in the configuration tries the
	// members insert, an existing table member included (it then adds no row).
	writesMember := m.state == "approved"
	if fail == "user.db audit" || (fail == "user.db member" && writesMember) {
		return http.StatusInternalServerError
	}
	m.half = true
	if to == "approved" && !m.member {
		m.member, m.approvedAdded = true, true
	}
	return http.StatusOK
}

// add is a direct add by by. A pending request ends approved by by first
// (spec §4.2, A-24); with it, or with an approval whose user.db half was not
// written, the add writes the keyed approve_signup row in its transaction.
func (m *signupModel) add(by string) int {
	if m.member {
		return http.StatusConflict
	}
	switch m.state {
	case "pending":
		m.state, m.decider, m.half = "approved", by, true
	case "approved":
		m.half = true
	}
	m.member = true
	return http.StatusCreated
}

func (m *signupModel) remove() int {
	if !m.member {
		return http.StatusNotFound
	}
	m.member = false
	return http.StatusNoContent
}

// SGI-2 r2 criterion B(5): approve and reject × where a write fails (the
// auth.db decision, the user.db member, the user.db audit row) × what comes
// next × whether the applicant was already a member. Every cell checks the answer of each step
// and, after it, the request, the members table, the audit rows carrying the
// request key (decider and time are the recorded decision's), and the
// applicant's result notification.
func TestSignups_transitionTable(t *testing.T) {
	opposite := map[string]string{"approved": "rejected", "rejected": "approved"}
	verb := map[string]string{"approved": "approve", "rejected": "reject"}
	for _, to := range []string{"approved", "rejected"} {
		for _, fail := range []string{"none", "auth.db decision", "user.db member", "user.db audit"} {
			for _, then := range []string{"same admin retries", "other admin retries", "opposite decision", "manual add", "remove", "old request resent"} {
				for _, before := range []bool{false, true} {
					name := fmt.Sprintf("%s/fail %s/%s/member before %v", to, fail, then, before)
					t.Run(name, func(t *testing.T) {
						e, f := newSignupEnv(t)
						a, b := freshAdmin(t, e, f, subAdmin), freshAdmin(t, e, f, subAdmin2)
						m := &signupModel{state: "pending"}
						if before {
							addMember(t, e, a, subApplicant)
							m.member = true
						}
						submit(t, e, subApplicant)
						step := func(label string, w *httptest.ResponseRecorder, want int) {
							t.Helper()
							if w.Code != want {
								t.Fatalf("%s = %d %s, want %d", label, w.Code, w.Body.String(), want)
							}
							checkSignupState(t, e, m)
						}
						decide := func(br *browser, by, dec, fail string) {
							t.Helper()
							heal := func() {}
							switch fail {
							case "auth.db decision":
								heal = failWrites(t, authDBPath(e), "signup_requests")
							case "user.db member":
								heal = failWrites(t, e.user.Path(), "members")
							case "user.db audit":
								heal = failWrites(t, e.user.Path(), "member_audit")
							}
							w := br.call(e, http.MethodPost, "/api/signups/"+subApplicant+"/"+verb[dec], "")
							heal()
							step(by+" "+verb[dec], w, m.decide(by, dec, fail))
						}

						decide(a, subAdmin, to, fail)
						f.advance(time.Minute)
						switch then {
						case "manual add":
							step("manual add", a.call(e, http.MethodPost, "/api/members", `{"sub":"`+subApplicant+`","note":"가족"}`), m.add(subAdmin))
						case "remove":
							step("remove", a.call(e, http.MethodDelete, "/api/members/"+subApplicant, ""), m.remove())
						case "same admin retries":
							decide(a, subAdmin, to, "none")
						case "other admin retries":
							decide(b, subAdmin2, to, "none")
						case "opposite decision":
							decide(b, subAdmin2, opposite[to], "none")
						case "old request resent":
							decide(a, subAdmin, to, "none")
						}
						f.advance(time.Minute)
						if m.state == "pending" {
							decide(b, subAdmin2, to, "none")
						} else {
							decide(b, subAdmin2, m.state, "none")
						}
						decide(a, subAdmin, m.state, "none")
					})
				}
			}
		}
	}
}

func checkSignupState(t *testing.T, e *env, m *signupModel) {
	t.Helper()
	q, ok, err := e.srv.oidc.Signups().Get(t.Context(), subApplicant)
	if err != nil || !ok {
		t.Fatalf("the request is gone: %v %v", ok, err)
	}
	if string(q.State) != m.state || (m.state != "pending" && q.DecidedBy != m.decider) {
		t.Fatalf("request %s by %q, want %s by %q", q.State, q.DecidedBy, m.state, m.decider)
	}
	if got := memberRows(t, e, subApplicant) == 1; got != m.member {
		t.Fatalf("member %v, want %v", got, m.member)
	}
	key := q.Key()
	keyed := map[string][]userdata.AuditEntry{}
	for _, action := range []string{"add", "approve_signup", "reject_signup"} {
		for _, row := range auditActions(t, e, action) {
			if row.Detail == key {
				keyed[action] = append(keyed[action], row)
			}
		}
	}
	want := map[string]int{}
	if m.half {
		switch {
		case m.state == "rejected":
			want["reject_signup"] = 1
		case m.approvedAdded:
			want["add"] = 1
		default:
			want["approve_signup"] = 1
		}
	}
	for _, action := range []string{"add", "approve_signup", "reject_signup"} {
		if len(keyed[action]) != want[action] {
			t.Fatalf("%d %s rows with the request key, want %d", len(keyed[action]), action, want[action])
		}
		for _, row := range keyed[action] {
			if row.Actor != q.DecidedBy || row.At != q.DecidedAt.Unix() {
				t.Fatalf("%s row by %s at %d, want the recorded decision's %s at %d", action, row.Actor, row.At, q.DecidedBy, q.DecidedAt.Unix())
			}
		}
	}
	results := resultNotes(t, e, subApplicant, signup.SignupApproved) + resultNotes(t, e, subApplicant, signup.SignupRejected)
	if decided := m.state != "pending"; results != map[bool]int{true: 1, false: 0}[decided] {
		t.Fatalf("%d result notifications with the request %s", results, m.state)
	}
}

// An interrupted approval of a configuration member changes no access: the
// member reads books throughout, and completing it adds only approve_signup.
func TestSignups_interruptedApprovalOfAConfigMemberKeepsAccess(t *testing.T) {
	e, f := newSignupEnv(t)
	submit(t, e, subReader)
	a, b := freshAdmin(t, e, f, subAdmin), freshAdmin(t, e, f, subAdmin2)
	reader := signedIn(t, e, f, subReader)
	heal := failWrites(t, e.user.Path(), "member_audit")
	errorBody(t, a.call(e, http.MethodPost, "/api/signups/"+subReader+"/approve", ""), http.StatusInternalServerError, CodeInternal)
	heal()
	if w := reader.get(e, "/api/books/"+e.bookZipID); w.Code != http.StatusOK {
		t.Fatalf("the configuration member during the interruption reads /api/books/{bid} = %d", w.Code)
	}
	if w := b.call(e, http.MethodPost, "/api/signups/"+subReader+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("completing = %d %s", w.Code, w.Body.String())
	}
	marks := auditActions(t, e, "approve_signup")
	if memberRows(t, e, subReader) != 0 || len(auditActions(t, e, "add")) != 0 || len(marks) != 1 || marks[0].Actor != subAdmin {
		t.Fatalf("after completing: %d member rows, %d add rows, approve_signup %+v; want 0, 0, one by the decider",
			memberRows(t, e, subReader), len(auditActions(t, e, "add")), marks)
	}
	if w := reader.get(e, "/api/books/"+e.bookZipID); w.Code != http.StatusOK {
		t.Fatalf("after completing /api/books/{bid} = %d", w.Code)
	}
}
