package main

import (
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
)

func authParams() url.Values {
	return url.Values{
		"response_type":         {"code"},
		"client_id":             {"shelf-e2e"},
		"redirect_uri":          {"http://127.0.0.1:1/api/auth/oidc/callback"},
		"scope":                 {"openid email profile"},
		"code_challenge":        {"x"},
		"code_challenge_method": {"S256"},
		"state":                 {"st"},
		"nonce":                 {"nc"},
	}
}

func testProvider(t *testing.T) (*provider, *httptest.Server, *http.Client) {
	t.Helper()
	p, err := newProvider("shelf-e2e", "http://127.0.0.1:1/api", "http://127.0.0.1:1/api/auth/oidc/callback", "", "alice=sub-a")
	if err != nil {
		t.Fatal(err)
	}
	p.registered = []string{"openid", "email", "profile"}
	srv := httptest.NewServer(p.routes())
	t.Cleanup(srv.Close)
	p.issuer = srv.URL
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return p, srv, client
}

func signUp(t *testing.T, srv *httptest.Server, client *http.Client, name, email string) *http.Response {
	t.Helper()
	form := authParams()
	form.Set("name", name)
	form.Set("email", email)
	res, err := client.PostForm(srv.URL+"/signup", form)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res
}

var uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func TestSignInPageOffersSignup(t *testing.T) {
	_, srv, client := testProvider(t)
	res, err := client.Get(srv.URL + "/authorize?" + authParams().Encode())
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	page := string(body)
	for _, want := range []string{`action="/signup"`, `name="name"`, `name="email"`, `가입하고 로그인`, `name="state" value="st"`} {
		if !strings.Contains(page, want) {
			t.Errorf("sign-in page lacks %q", want)
		}
	}
}

func TestSignupCreatesAUserSignsInAndCarriesTheProfile(t *testing.T) {
	p, srv, client := testProvider(t)
	res := signUp(t, srv, client, "새 신청자", "new@example.test")
	if res.StatusCode != http.StatusFound {
		t.Fatalf("status %d, want 302", res.StatusCode)
	}
	loc, _ := url.Parse(res.Header.Get("Location"))
	if loc.Query().Get("code") == "" || loc.Query().Get("state") != "st" {
		t.Fatalf("redirect %q carries no code or the wrong state", loc)
	}
	ev := p.events[len(p.events)-1]
	if ev.Outcome != "signup" || !uuidRe.MatchString(ev.Sub) {
		t.Fatalf("event %+v: want outcome signup with a UUID v4 sub", ev)
	}
	if got := p.profiles[ev.Sub]; got.Email != "new@example.test" || got.Name != "새 신청자" || got.Picture != "ok" || got.EmailVerified {
		t.Fatalf("profile %+v", got)
	}
	if !p.knows(ev.Sub) {
		t.Fatal("the new user is not listed")
	}

	// uni-auth's own session now names the new user: the next request needs no page.
	res2, err := client.Get(srv.URL + "/authorize?" + authParams().Encode())
	if err != nil {
		t.Fatal(err)
	}
	res2.Body.Close()
	if last := p.events[len(p.events)-1]; last.Outcome != "code" || last.Sub != ev.Sub {
		t.Fatalf("next authorize %+v, want a code for %s", last, ev.Sub)
	}

	// A second sign-up, in another browser, is a different person.
	jar, _ := cookiejar.New(nil)
	other := &http.Client{Jar: jar, CheckRedirect: client.CheckRedirect}
	signUp(t, srv, other, "둘째", "second@example.test")
	if second := p.events[len(p.events)-1]; second.Sub == ev.Sub || !uuidRe.MatchString(second.Sub) {
		t.Fatalf("second sign-up %+v reuses or malforms the sub", second)
	}
}

func TestSignupRefusesAMissingNameOrABadRequest(t *testing.T) {
	p, srv, client := testProvider(t)
	if res := signUp(t, srv, client, "", "x@example.test"); res.StatusCode != http.StatusBadRequest {
		t.Errorf("no name: status %d, want 400", res.StatusCode)
	}
	form := authParams()
	form.Set("client_id", "other")
	form.Set("name", "n")
	res, err := client.PostForm(srv.URL+"/signup", form)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusBadRequest {
		t.Errorf("wrong client: status %d, want 400", res.StatusCode)
	}
	if len(p.users) != 1 {
		t.Errorf("users %v: a refused sign-up must add nobody", p.users)
	}
}
