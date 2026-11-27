package config

import (
	"slices"
	"strings"
	"testing"
)

const oidcProfileBase = `auth:
  mode: oidc
  oidc:
    issuer: "https://auth.example.test"
    client_id: "zip-viewer"
    audience: "https://library.example.test/api"
    redirect_url: "https://library.example.test/api/auth/oidc/callback"
    allowed_subs: ["sub-a"]
`

func TestOIDCProfile_defaultsAreOpenIDOnlyAndNoPictureHosts(t *testing.T) {
	t.Parallel()
	cfg := parseYAML(t, withRoots(oidcProfileBase))
	if got := cfg.Auth.OIDC.Scopes; !slices.Equal(got, []string{"openid"}) {
		t.Errorf("auth.oidc.scopes = %q, want [openid]", got)
	}
	if got := cfg.Auth.OIDC.PictureHosts; len(got) != 0 {
		t.Errorf("auth.oidc.picture_hosts = %q, want empty", got)
	}
	if cfg.Auth.OIDC.ProfileEnabled() {
		t.Error("ProfileEnabled() with openid alone, want false")
	}
}

func TestOIDCProfile_acceptedValues(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		scopes  string
		profile bool
	}{
		{`["openid"]`, false},
		{`["openid", "email"]`, true},
		{`["openid", "profile"]`, true},
		{`["profile", "openid", "email"]`, true},
	} {
		cfg := parseYAML(t, withRoots(oidcProfileBase+"    scopes: "+tc.scopes+"\n"+
			`    picture_hosts: ["lh3.googleusercontent.com", "k.kakaocdn.net", "127.0.0.1"]`+"\n"))
		if cfg.Auth.OIDC.ProfileEnabled() != tc.profile {
			t.Errorf("scopes %s: ProfileEnabled() = %v, want %v", tc.scopes, !tc.profile, tc.profile)
		}
		if len(cfg.Auth.OIDC.PictureHosts) != 3 {
			t.Errorf("picture_hosts = %q", cfg.Auth.OIDC.PictureHosts)
		}
	}
}

func TestOIDCProfile_badValuesAreStartupErrors(t *testing.T) {
	t.Parallel()
	for name, add := range map[string]string{
		"openid missing":       `    scopes: ["email", "profile"]`,
		"empty list":           `    scopes: []`,
		"offline_access":       `    scopes: ["openid", "offline_access"]`,
		"unknown scope":        `    scopes: ["openid", "phone"]`,
		"duplicate":            `    scopes: ["openid", "email", "email"]`,
		"scope with space":     `    scopes: ["openid email"]`,
		"host with scheme":     `    picture_hosts: ["https://lh3.googleusercontent.com"]`,
		"host with port":       `    picture_hosts: ["lh3.googleusercontent.com:443"]`,
		"host with path":       `    picture_hosts: ["lh3.googleusercontent.com/a"]`,
		"host upper case":      `    picture_hosts: ["LH3.googleusercontent.com"]`,
		"host trailing dot":    `    picture_hosts: ["lh3.googleusercontent.com."]`,
		"host wildcard":        `    picture_hosts: ["*.googleusercontent.com"]`,
		"host empty":           `    picture_hosts: [""]`,
		"host userinfo":        `    picture_hosts: ["a@lh3.googleusercontent.com"]`,
		"host non-ascii (IDN)": `    picture_hosts: ["사진.example"]`,
	} {
		err := parseYAMLErr(t, withRoots(oidcProfileBase+add+"\n"))
		if !strings.Contains(err.Error(), "auth.oidc.") {
			t.Errorf("%s: the error does not name an auth.oidc key: %v", name, err)
		}
	}
}
