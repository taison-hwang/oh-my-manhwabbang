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
	if !parseYAML(t, withRoots(oidcProfileBase+"    signup_requests: true\n")).Auth.OIDC.SignupRequests {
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
