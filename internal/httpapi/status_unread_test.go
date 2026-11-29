package httpapi

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

// SGI-4 (amendment A-25): with signup requests on, the signed-in user of
// GET /api/auth/status carries the count the notification icon draws first —
// the caller's own unseen, unhidden notifications, a 가입 신청 도착 only while
// its request is pending. Its presence is what tells the app the feature is on.
func TestAuthStatus_unreadNotificationsWithSignupRequestsOn(t *testing.T) {
	e, f := newSignupEnv(t)
	unread := func(b *browser) *int {
		t.Helper()
		w := b.call(e, http.MethodGet, "/api/auth/status", "")
		var out struct {
			User struct {
				Unread *int `json:"unread_notifications"`
			} `json:"user"`
		}
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatalf("status = %d %s", w.Code, w.Body.String())
		}
		return out.User.Unread
	}
	admin, admin2 := signedIn(t, e, f, subAdmin), signedIn(t, e, f, subAdmin2)
	if n := unread(admin); n == nil || *n != 0 {
		t.Fatalf("no notification yet: unread_notifications = %v, want 0", n)
	}
	submit(t, e, subApplicant)
	submit(t, e, subApplicant2)
	if n := unread(admin); n == nil || *n != 2 {
		t.Fatalf("two pending requests: unread_notifications = %v, want 2", n)
	}
	ns := notificationIDs(t, e, admin)
	if w := admin.call(e, http.MethodDelete, "/api/notifications/"+ns[0], ""); w.Code != http.StatusNoContent {
		t.Fatalf("hide = %d", w.Code)
	}
	if n := unread(admin); n == nil || *n != 1 {
		t.Fatalf("one hidden: unread_notifications = %v, want 1", n)
	}
	if n := unread(admin2); n == nil || *n != 2 {
		t.Fatalf("the other admin: unread_notifications = %v, want 2", n)
	}
	fresh := freshAdmin(t, e, f, subAdmin)
	if w := fresh.call(e, http.MethodPost, "/api/signups/"+subApplicant2+"/approve", ""); w.Code != http.StatusOK {
		t.Fatalf("approve = %d", w.Code)
	}
	if n := unread(admin2); n == nil || *n != 1 {
		t.Fatalf("a decided request no longer counts: unread_notifications = %v, want 1", n)
	}
}

func TestAuthStatus_noUnreadNotificationsWithSignupRequestsOff(t *testing.T) {
	e, f := newOIDCEnv(t)
	b := signedIn(t, e, f, subAdmin)
	if body := b.call(e, http.MethodGet, "/api/auth/status", "").Body.String(); strings.Contains(body, "unread_notifications") {
		t.Fatalf("signup requests off: %s", body)
	}
	if body := e.get("/api/auth/status").Body.String(); strings.Contains(body, "unread_notifications") {
		t.Fatalf("no session: %s", body)
	}
}

func notificationIDs(t *testing.T, e *env, b *browser) []string {
	t.Helper()
	var out struct {
		Notifications []struct {
			ID int64 `json:"id"`
		} `json:"notifications"`
	}
	w := b.call(e, http.MethodGet, "/api/notifications", "")
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &out) != nil {
		t.Fatalf("notifications = %d %s", w.Code, w.Body.String())
	}
	ids := make([]string, len(out.Notifications))
	for i, n := range out.Notifications {
		ids[i] = strconv.FormatInt(n.ID, 10)
	}
	return ids
}
