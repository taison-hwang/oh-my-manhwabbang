package config

import (
	"strings"
	"testing"
)

func TestOIDCSignup_offByDefaultAndOnWhenSet(t *testing.T) {
	t.Parallel()
	if parseYAML(t, withRoots(oidcProfileBase)).Auth.OIDC.SignupRequests {
		t.Error("auth.oidc.signup_requests defaults to true, want false")
	}
	if parseYAML(t, withRoots(oidcProfileBase+"    signup_requests: false\n")).Auth.OIDC.SignupRequests {
		t.Error("signup_requests: false read as true")
	}
	if !parseYAML(t, withRoots(oidcProfileBase+signupScopes+"    signup_requests: true\n")).Auth.OIDC.SignupRequests {
		t.Error("signup_requests: true read as false")
	}
}

func TestOIDCSignup_notABoolIsAStartupError(t *testing.T) {
	t.Parallel()
	err := parseYAMLErr(t, withRoots(oidcProfileBase+"    signup_requests: \"yes please\"\n"))
	if !strings.Contains(err.Error(), "signup_requests") {
		t.Errorf("the error does not name the key: %v", err)
	}
}

// Outside oidc mode the auth.oidc block is not read (E-74 §2.19), so the key
// is ignored there just as scopes and picture_hosts are.
func TestOIDCSignup_ignoredOutsideOIDCMode(t *testing.T) {
	t.Parallel()
	for _, extra := range []string{
		"    signup_requests: true\n",
		"    scopes: [\"bogus\"]\n", // the rule this mirrors
	} {
		cfg := parseYAML(t, withRoots("auth:\n  password: \"pw\"\n  oidc:\n"+extra))
		if cfg.Auth.IsOIDC() {
			t.Fatal("password config read as oidc")
		}
	}
}

const signupScopes = "    scopes: [\"openid\", \"email\", \"profile\"]\n"

// E-81 S3: the admins judge an applicant by the profile uni-auth gives, so the
// feature needs both scopes that carry it.
func TestOIDCSignup_needsTheEmailAndProfileScopes(t *testing.T) {
	t.Parallel()
	for _, scopes := range []string{"", "    scopes: [\"openid\"]\n", "    scopes: [\"openid\", \"email\"]\n", "    scopes: [\"openid\", \"profile\"]\n"} {
		err := parseYAMLErr(t, withRoots(oidcProfileBase+scopes+"    signup_requests: true\n"))
		if !strings.Contains(err.Error(), "signup_requests") || !strings.Contains(err.Error(), "scopes") {
			t.Errorf("scopes %q: the error does not name both keys: %v", scopes, err)
		}
	}
}

func TestOIDCLoginMethods_defaultEmptyAndReadInOrder(t *testing.T) {
	t.Parallel()
	if got := parseYAML(t, withRoots(oidcProfileBase)).Auth.OIDC.LoginMethods; len(got) != 0 {
		t.Errorf("login_methods defaults to %q, want empty", got)
	}
	got := parseYAML(t, withRoots(oidcProfileBase+"    login_methods: [\"google\", \"kakao\", \"email\"]\n")).Auth.OIDC.LoginMethods
	if strings.Join(got, ",") != "google,kakao,email" {
		t.Errorf("login_methods = %q", got)
	}
}

func TestOIDCLoginMethods_badIDsAreStartupErrors(t *testing.T) {
	t.Parallel()
	for _, bad := range []string{`"Google"`, `"kakao "`, `""`, `"-x"`, `"a/b"`, `"` + strings.Repeat("a", 33) + `"`, `"google", "google"`} {
		err := parseYAMLErr(t, withRoots(oidcProfileBase+"    login_methods: ["+bad+"]\n"))
		if !strings.Contains(err.Error(), "login_methods") {
			t.Errorf("%s: the error does not name the key: %v", bad, err)
		}
	}
	if got := parseYAML(t, withRoots(oidcProfileBase+"    login_methods: [\""+strings.Repeat("a", 32)+"\", \"x_y-1\"]\n")).Auth.OIDC.LoginMethods; len(got) != 2 {
		t.Errorf("valid ids refused: %q", got)
	}
}
