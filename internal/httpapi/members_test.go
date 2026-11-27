package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"shelf/internal/auth/oidc/oidctest"
	"shelf/internal/principal"
	"shelf/internal/userdata"
)

const subNewcomer = "sub-newcomer-0001"

func (b *browser) call(e *env, method, target, body string) *httptest.ResponseRecorder {
	e.t.Helper()
	w := e.do(method, target, strings.NewReader(body), b.send, sameSite,
		func(r *http.Request) { r.Header.Set("Content-Type", "application/json") })
	b.keep(w)
	return w
}

func htmlPage(r *http.Request) { r.Header.Set("Accept", "text/html") }

// adminSession is a signed-in, freshly re-authenticated administrator.
func adminSession(t *testing.T, e *env, f *oidcFixture) *browser {
	t.Helper()
	b := newBrowser()
	f.login(e, b, subAdmin)
	if w := f.reauth(e, b, subAdmin); w.Code != http.StatusFound {
		t.Fatalf("reauth = %d", w.Code)
	}
	return b
}

func addMember(t *testing.T, e *env, b *browser, sub string) {
	t.Helper()
	body := `{"sub":"` + sub + `","note":"가족"}`
	if w := b.call(e, http.MethodPost, "/api/members", body); w.Code != http.StatusCreated {
		t.Fatalf("add %s = %d: %s", sub, w.Code, w.Body.String())
	}
}

// MC-1: nothing configured, nothing in the table: nobody gets in.
func TestMembers_emptyListsDenyEveryone(t *testing.T) {
	f := newOIDCFixture(t)
	f.allow, f.admin = nil, nil
	e := newEnv(t, withStatic(), withOIDC(f))
	b := newBrowser()
	cb := f.prov.Authorize(t, f.start(e, b, ""), subReader)
	if w := b.get(e, cb, htmlPage); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), subReader) {
		t.Fatalf("callback = %d, want the 403 page naming the sub: %s", w.Code, w.Body.String())
	}
	if w := b.get(e, "/api/series"); w.Code != http.StatusUnauthorized {
		t.Fatalf("a refused login left a session: %d", w.Code)
	}
}

// MC-2, MC-3, MC-9, MC-10 and the audit trail in one story.
func TestMembers_addThenRemoveTakesEffectWithoutARestart(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	guest := newBrowser()

	cb := f.prov.Authorize(t, f.start(e, guest, ""), subNewcomer)
	if w := guest.get(e, cb, htmlPage); w.Code != http.StatusForbidden {
		t.Fatalf("before the add the callback = %d, want 403", w.Code)
	}
	addMember(t, e, admin, subNewcomer)
	f.login(e, guest, subNewcomer)
	if w := guest.get(e, "/api/series"); w.Code != http.StatusOK {
		t.Fatalf("after the add /api/series = %d: %s", w.Code, w.Body.String())
	}
	if _, err := e.user.PutProgress(principal.With(t.Context(), principal.Principal{Sub: subNewcomer}),
		userdata.ProgressUpdate{BookID: "b-kept", SeriesID: "s", RootName: "r", BookPath: "p", Page: 3, PageCount: 9}); err != nil {
		t.Fatalf("seeding the newcomer's progress: %v", err)
	}

	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Fatalf("remove = %d: %s", w.Code, w.Body.String())
	}
	wantReason(t, guest.get(e, "/api/series"), http.StatusForbidden, CodeForbidden, "not_allowed")

	// A removed member who still holds a session page sees their own sub.
	addMember(t, e, admin, subNewcomer)
	f.login(e, guest, subNewcomer)
	if w := admin.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""); w.Code != http.StatusNoContent {
		t.Fatalf("second remove = %d", w.Code)
	}
	if w := guest.get(e, "/", htmlPage); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), subNewcomer) {
		t.Fatalf("mid-session 403 page = %d, want it to show %s: %s", w.Code, subNewcomer, w.Body.String())
	}

	// Their own rows stay for a later re-add.
	if got, err := e.user.GetProgress(principal.With(t.Context(), principal.Principal{Sub: subNewcomer}), "b-kept"); err != nil || got.LastPage != 3 {
		t.Fatalf("the removed member's progress = %+v, %v", got, err)
	}

	var list membersDTO
	if w := admin.get(e, "/api/members"); w.Code != http.StatusOK {
		t.Fatalf("GET /api/members = %d", w.Code)
	} else if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Audit) != 4 || list.Audit[0].Action != "remove" || list.Audit[0].Actor != subAdmin || list.Audit[3].Action != "add" {
		t.Fatalf("audit = %+v, want add, remove, add, remove (newest first)", list.Audit)
	}
	if !list.CanManageAdmin {
		t.Fatal("a configured administrator should be offered the admin switch")
	}
}

// MC-4 and MC-5.
func TestMembers_protectedRowsAndPrivilegeEscalation(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	if w := admin.call(e, http.MethodPatch, "/api/members/"+subNewcomer, `{"admin":true}`); w.Code != http.StatusOK {
		t.Fatalf("a configured admin promoting = %d: %s", w.Code, w.Body.String())
	}

	for name, c := range map[string]struct{ method, sub, body string }{
		"remove a configured admin":  {http.MethodDelete, subAdmin, ""},
		"remove a configured member": {http.MethodDelete, subReader, ""},
		"demote a configured admin":  {http.MethodPatch, subAdmin, `{"admin":false}`},
		"promote a configured sub":   {http.MethodPatch, subReader, `{"admin":true}`},
	} {
		w := admin.call(e, c.method, "/api/members/"+c.sub, c.body)
		t.Run(name, func(t *testing.T) { wantReason(t, w, http.StatusConflict, CodeConflict, "bootstrap_admin") })
	}
	if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"`+subReader+`"}`); w.Code != http.StatusConflict {
		t.Fatalf("adding a configured sub = %d, want 409", w.Code)
	}

	// The promoted member is an administrator but not a configured one.
	deputy := newBrowser()
	f.login(e, deputy, subNewcomer)
	f.reauth(e, deputy, subNewcomer)
	addMember(t, e, deputy, "sub-friend-0001")
	wantReason(t, deputy.call(e, http.MethodPatch, "/api/members/sub-friend-0001", `{"admin":true}`),
		http.StatusForbidden, CodeForbidden, "admin_only")
	wantReason(t, deputy.call(e, http.MethodDelete, "/api/members/"+subNewcomer, ""), http.StatusConflict, CodeConflict, "self")
	wantReason(t, deputy.call(e, http.MethodPatch, "/api/members/"+subNewcomer, `{"admin":false}`),
		http.StatusConflict, CodeConflict, "self")
	wantReason(t, deputy.call(e, http.MethodDelete, "/api/members/"+subAdmin, ""), http.StatusConflict, CodeConflict, "bootstrap_admin")
	if w := deputy.call(e, http.MethodDelete, "/api/members/sub-friend-0001", ""); w.Code != http.StatusNoContent {
		t.Fatalf("a deputy removing a plain member = %d", w.Code)
	}
}

// MC-6, MC-7 and MC-8.
func TestMembers_gates(t *testing.T) {
	e, f := newOIDCEnv(t)
	reader := newBrowser()
	f.login(e, reader, subReader)
	admin := newBrowser()
	f.login(e, admin, subAdmin)

	writes := []struct{ method, target, body string }{
		{http.MethodPost, "/api/members", `{"sub":"x1"}`},
		{http.MethodDelete, "/api/members/x1", ""},
		{http.MethodPatch, "/api/members/x1", `{"admin":true}`},
	}
	for _, c := range writes {
		wantReason(t, reader.call(e, c.method, c.target, c.body), http.StatusForbidden, CodeForbidden, "admin_only")
		wantReason(t, admin.call(e, c.method, c.target, c.body), http.StatusForbidden, CodeForbidden, "reauth_required")
	}
	wantReason(t, reader.get(e, "/api/members"), http.StatusForbidden, CodeForbidden, "admin_only")
	if w := admin.get(e, "/api/members"); w.Code != http.StatusOK {
		t.Fatalf("an admin reading the list needs no reauth: %d", w.Code)
	}

	f.reauth(e, admin, subAdmin)
	addMember(t, e, admin, "x1")
	f.advance(16 * time.Minute)
	wantReason(t, admin.call(e, http.MethodDelete, "/api/members/x1", ""), http.StatusForbidden, CodeForbidden, "reauth_required")

	f.reauth(e, admin, subAdmin)
	for name, mutate := range map[string]func(*http.Request){
		"a foreign Origin":       func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") },
		"no Origin, cross-site":  func(r *http.Request) { r.Header.Del("Origin"); r.Header.Set("Sec-Fetch-Site", "cross-site") },
		"no Origin and no fetch": func(r *http.Request) { r.Header.Del("Origin") },
	} {
		w := e.do(http.MethodPost, "/api/members", strings.NewReader(`{"sub":"x2"}`), admin.send, sameSite, mutate)
		t.Run(name, func(t *testing.T) { wantReason(t, w, http.StatusForbidden, CodeForbidden, "cross_origin") })
	}
}

// MC-13.
func TestMembers_aFailingTableLetsOnlyTheConfiguredListIn(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	guest, reader := newBrowser(), newBrowser()
	f.login(e, guest, subNewcomer)
	f.login(e, reader, subReader)

	f.hook.membersDown.Store(true)
	wantReason(t, guest.get(e, "/api/series"), http.StatusForbidden, CodeForbidden, "not_allowed")
	if w := reader.get(e, "/api/series"); w.Code != http.StatusOK {
		t.Fatalf("a configured user during the outage = %d, want 200", w.Code)
	}
}

// MC-14.
func TestMembers_refusesBadInput(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	for name, body := range map[string]string{
		"empty": `{"sub":""}`, "space": `{"sub":"a b"}`, "slash": `{"sub":"a/b"}`,
		"long sub":  `{"sub":"` + strings.Repeat("a", 129) + `"}`,
		"long note": `{"sub":"ok-1","note":"` + strings.Repeat("가", 41) + `"}`,
		"unknown":   `{"sub":"ok-1","role":"admin"}`,
	} {
		if w := admin.call(e, http.MethodPost, "/api/members", body); w.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400: %s", name, w.Code, w.Body.String())
		}
	}
	addMember(t, e, admin, "ok-1")
	if w := admin.call(e, http.MethodPost, "/api/members", `{"sub":"ok-1"}`); w.Code != http.StatusConflict {
		t.Errorf("a duplicate = %d, want 409", w.Code)
	}
	if w := admin.call(e, http.MethodDelete, "/api/members/ghost", ""); w.Code != http.StatusNotFound {
		t.Errorf("removing a stranger = %d, want 404", w.Code)
	}
	rows, _ := e.user.ListMembers(t.Context())
	if len(rows) != 1 {
		t.Fatalf("rejected input changed the table: %+v", rows)
	}
}

// MC-11: no sub, no members.
func TestMembers_otherModesHaveNoEndpoint(t *testing.T) {
	for name, e := range map[string]*env{"no auth": newEnv(t), "password": newEnv(t, withPassword("hunter2"))} {
		for _, c := range []struct{ method, target string }{
			{http.MethodGet, "/api/members"}, {http.MethodPost, "/api/members"}, {http.MethodDelete, "/api/members/x"},
		} {
			w := e.do(c.method, c.target, strings.NewReader(`{}`), func(r *http.Request) {
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Sec-Fetch-Site", "same-origin")
				if name == "password" {
					r.AddCookie(loginCookie(t, e, "hunter2"))
				}
			})
			if w.Code != http.StatusNotFound {
				t.Errorf("%s %s %s = %d, want 404", name, c.method, c.target, w.Code)
			}
		}
	}
}

// MC-12: the progress document carries no member and cannot make one.
func TestMembers_notPartOfExportOrImport(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	if w := admin.get(e, "/api/progress/export"); w.Code != http.StatusOK || strings.Contains(w.Body.String(), subNewcomer) {
		t.Fatalf("export = %d and must not carry the member: %s", w.Code, w.Body.String())
	}
	doc := `{"format":"shelf-progress/2","exported_at":1,"id_version":"shelf-id/1","items":[],"members":[{"sub":"sub-smuggled-1","admin":true}]}`
	admin.call(e, http.MethodPost, "/api/progress/import", doc)
	rows, _ := e.user.ListMembers(t.Context())
	if len(rows) != 1 || rows[0].Sub != subNewcomer {
		t.Fatalf("an imported document changed the members: %+v", rows)
	}
}

// A sub that is both in the configured allow list and marked admin in the
// table is listed as the administrator it effectively is.
func TestMembers_listShowsTheEffectiveRoleWhenConfigAndTableOverlap(t *testing.T) {
	e, f := newOIDCEnv(t)
	admin := adminSession(t, e, f)
	addMember(t, e, admin, subNewcomer)
	if w := admin.call(e, http.MethodPatch, "/api/members/"+subNewcomer, `{"admin":true}`); w.Code != http.StatusOK {
		t.Fatalf("promote = %d: %s", w.Code, w.Body.String())
	}
	// In place: the service shares this backing array (see oidc_test.go).
	e.cfg.Auth.OIDC.AllowedSubs[0] = subNewcomer

	// The overlapping admin demoting itself gets the configuration's 409, not 403.
	deputy := newBrowser()
	f.login(e, deputy, subNewcomer)
	f.reauth(e, deputy, subNewcomer)
	wantReason(t, deputy.call(e, http.MethodPatch, "/api/members/"+subNewcomer, `{"admin":false}`),
		http.StatusConflict, CodeConflict, "bootstrap_admin")
	wantReason(t, deputy.call(e, http.MethodPatch, "/api/members/"+subAdmin, `{"admin":false}`),
		http.StatusForbidden, CodeForbidden, "admin_only")

	var list membersDTO
	w := admin.get(e, "/api/members")
	if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	for _, m := range list.Members {
		if m.Sub == subNewcomer {
			if m.Role != "admin" || m.Source != "config" {
				t.Fatalf("overlapping sub listed as %+v, want an admin from the configuration", m)
			}
			return
		}
	}
	t.Fatalf("%s is not listed: %s", subNewcomer, w.Body.String())
}

// MB-4 A3: the screen tells "collection is off" from "on, but this member has
// not logged in since" by a flag, not by guessing from the rows. Off, the body
// is what it was before the flag existed.
func TestMembers_profilesCollectedFlag(t *testing.T) {
	t.Run("off: the key is absent", func(t *testing.T) {
		e, f := newOIDCEnv(t)
		b := newBrowser()
		f.login(e, b, subAdmin)
		w := b.get(e, "/api/members")
		if w.Code != http.StatusOK || strings.Contains(w.Body.String(), "profiles_collected") {
			t.Fatalf("members with collection off = %d %s", w.Code, w.Body.String())
		}
		// The response type as MB-3 (d492129) shipped it, re-encoded: the bytes match.
		var before struct {
			Members        []memberDTO `json:"members"`
			Audit          []auditDTO  `json:"audit"`
			CanManageAdmin bool        `json:"can_manage_admins"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &before); err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		writeJSON(rec, http.StatusOK, before)
		if rec.Body.String() != w.Body.String() {
			t.Fatalf("the off body differs from MB-3's shape:\n got %s\nwant %s", w.Body.String(), rec.Body.String())
		}
	})
	t.Run("on: true even for a member with no profile yet", func(t *testing.T) {
		e, f, _ := profileEnv(t, map[string]oidctest.UserProfile{subAdmin: {Email: "admin@example.test"}})
		b := newBrowser()
		f.login(e, b, subAdmin)
		w := b.get(e, "/api/members")
		var out struct {
			ProfilesCollected *bool            `json:"profiles_collected"`
			Members           []map[string]any `json:"members"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if out.ProfilesCollected == nil || !*out.ProfilesCollected {
			t.Fatalf("profiles_collected = %v; body %s", out.ProfilesCollected, w.Body.String())
		}
		for _, m := range out.Members {
			if m["sub"] == subReader {
				if _, ok := m["profile_updated_at"]; ok {
					t.Fatalf("a member who never logged in has a profile: %v", m)
				}
				return
			}
		}
		t.Fatalf("no row for %s: %s", subReader, w.Body.String())
	})
}
