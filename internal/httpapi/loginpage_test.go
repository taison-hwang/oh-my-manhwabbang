package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNotAllowedPage_idIsOneTapAndTheFlowIsSaid(t *testing.T) {
	const sub = "01a173a5-7c1e-7d2a-9b11-0123456789ab"
	s := &Server{}
	w := httptest.NewRecorder()
	s.writeOIDCPage(w, httptest.NewRequest(http.MethodGet, "/api/auth/oidc/callback", nil), http.StatusForbidden,
		oidcPage{Kind: pageNotAllowed, Sub: sub})
	body := w.Body.String()

	if w.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", w.Code)
	}
	if !strings.Contains(body, `<code class="sub">`+sub+`</code>`) {
		t.Fatalf("the whole sub is not in the selectable code element; body %s", body)
	}
	if !strings.Contains(body, "code.sub { user-select: all;") {
		t.Fatal("the sub is not selected whole by one click or tap")
	}
	for _, words := range []string{"사용자 ID", "관리자", "‘회원’"} {
		if !strings.Contains(body, words) {
			t.Errorf("the page does not say %q", words)
		}
	}
	if lower := strings.ToLower(body); strings.Contains(lower, "<script") || strings.Contains(lower, "onclick") {
		t.Fatal("the page carries a script; CSP and Trusted Types allow none")
	}
	if strings.Count(body, sub) != 1 {
		t.Fatalf("the sub appears %d times, want once", strings.Count(body, sub))
	}
}
