package config

import "testing"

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
		{"enabled true in oidc mode", oidcProfileBase + "opds:\n  enabled: true\n", true},
		{"enabled false in oidc mode", oidcProfileBase + "opds:\n  enabled: false\n", false},
	} {
		if got := parseYAML(t, withRoots(tc.yaml)).OPDS.Enabled; got != tc.want {
			t.Errorf("%s: opds.enabled = %t, want %t", tc.name, got, tc.want)
		}
	}
}
