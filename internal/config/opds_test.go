package config

import (
	"strings"
	"testing"
)

func TestOPDS_offByDefaultAndOnWhenSet(t *testing.T) {
	t.Parallel()
	password := "auth:\n  password: \"pw\"\n"
	for _, tc := range []struct {
		name, yaml string
		want       bool
	}{
		{"no block", "", false},
		{"enabled false", "opds:\n  enabled: false\n", false},
		{"enabled true without auth", "opds:\n  enabled: true\n", true},
		{"enabled true in password mode", password + "opds:\n  enabled: true\n", true},
		{"enabled false in oidc mode", oidcProfileBase + "opds:\n  enabled: false\n", false},
	} {
		if got := parseYAML(t, withRoots(tc.yaml)).OPDS.Enabled; got != tc.want {
			t.Errorf("%s: opds.enabled = %t, want %t", tc.name, got, tc.want)
		}
	}
}

// E-76 §2.7: no OPDS reader can sign in through uni-auth, so until app tokens
// exist the combination would only ever answer 401.
func TestOPDS_inOIDCModeIsAStartupErrorThatSaysWhy(t *testing.T) {
	t.Parallel()
	err := parseYAMLErr(t, withRoots(oidcProfileBase+"opds:\n  enabled: true\n"))
	for _, want := range []string{"opds.enabled", "oidc", "app token"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("the error does not mention %q: %v", want, err)
		}
	}
}
