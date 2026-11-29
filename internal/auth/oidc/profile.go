package oidc

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// The userinfo limits of ruling E-80 §2.3.
const (
	userinfoTimeout = 5 * time.Second
	userinfoMaxBody = 64 << 10
	maxEmailBytes   = 254
	maxNameBytes    = 256
	// pictureWorkers bounds concurrent picture downloads; a login that finds
	// them all busy leaves its picture for the next login.
	pictureWorkers = 2
)

// Profile is the display profile of ruling E-80: a cache of what uni-auth's
// userinfo said at the last login. No decision reads it.
type Profile struct {
	Email         string
	EmailVerified bool
	Name          string
	// LoginProvider is the provider of the last login as uni-auth names it
	// (google, kakao, password, …), or "" when it named none.
	LoginProvider string
	UpdatedAt     time.Time
	HasAvatar     bool
}

const profileSchema = `
CREATE TABLE IF NOT EXISTS user_profiles (
    user_sub       TEXT PRIMARY KEY,
    email          TEXT NOT NULL,
    email_verified INTEGER NOT NULL,
    name           TEXT NOT NULL,
    picture_url    TEXT NOT NULL,
    login_provider TEXT NOT NULL,
    avatar_source  TEXT NOT NULL,
    updated_at     INTEGER NOT NULL
);
`

type userinfoError string

func (e userinfoError) Error() string { return string(e) }

// userinfoClaims is everything read from a userinfo answer; other fields are
// not decoded.
type userinfoClaims struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
	LoginProvider string `json:"-"`
}

// loginProviderID is the shape uni-auth's provider identifiers take. The set
// is not closed: a provider uni-auth adds shows as its identifier.
var loginProviderID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)

// parseLoginProvider reads userinfo's login_provider. Anything but a string
// of loginProviderID's shape is no value; reason then names what it was,
// never the value itself.
func parseLoginProvider(raw json.RawMessage) (id, reason string) {
	if len(raw) == 0 {
		return "", ""
	}
	var v string
	if raw[0] != '"' || json.Unmarshal(raw, &v) != nil {
		return "", "not a string"
	}
	if !loginProviderID.MatchString(v) {
		return "", "not an identifier"
	}
	return v, ""
}

// userinfo calls the discovery document's userinfo_endpoint once with the
// login's access token. An endpoint off the issuer's origin is not called:
// the token would go to whoever the document names.
func (s *Service) userinfo(ctx context.Context, m *metadata, sub, accessToken string) (userinfoClaims, error) {
	endpoint := m.userinfoURL()
	u, err := url.Parse(endpoint)
	if endpoint == "" || err != nil || u.User != nil || origin(u) != s.issuerOrigin {
		return userinfoClaims{}, userinfoError("no userinfo endpoint on the issuer's origin")
	}
	ctx, cancel := context.WithTimeout(ctx, userinfoTimeout)
	defer cancel()
	req := (&http.Request{Method: http.MethodGet, URL: u, Host: u.Host, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1,
		Header: http.Header{"Accept": {"application/json"}, "Authorization": {"Bearer " + accessToken}}}).WithContext(ctx)
	resp, err := s.client.Do(req)
	if err != nil {
		return userinfoClaims{}, userinfoError("userinfo could not be reached")
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return userinfoClaims{}, userinfoError("userinfo answered " + http.StatusText(resp.StatusCode))
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, userinfoMaxBody+1))
	if err != nil {
		return userinfoClaims{}, userinfoError("userinfo could not be read")
	}
	if len(body) > userinfoMaxBody {
		return userinfoClaims{}, userinfoError("userinfo answer over the size limit")
	}
	var c userinfoClaims
	if err := json.Unmarshal(body, &c); err != nil {
		return userinfoClaims{}, userinfoError("userinfo answer is not the expected JSON")
	}
	if c.Sub != sub {
		return userinfoClaims{}, userinfoError("userinfo names another user")
	}
	c.Email = cleanText(c.Email, maxEmailBytes, false)
	c.EmailVerified = c.EmailVerified && c.Email != ""
	c.Name = cleanText(c.Name, maxNameBytes, true)
	if len(c.Picture) > pictureMaxURL || strings.ContainsFunc(c.Picture, func(r rune) bool { return r <= ' ' || r >= 0x7f }) {
		c.Picture = ""
	}
	if s.profiles != nil && s.profiles.provider {
		// Struct decoding matches keys case-insensitively; the claim is the exact key only.
		var keys map[string]json.RawMessage
		_ = json.Unmarshal(body, &keys)
		raw := keys["login_provider"]
		var reason string
		if c.LoginProvider, reason = parseLoginProvider(raw); reason != "" {
			s.log.Warn("login provider not accepted", "sub", sub, "reason", reason, "bytes", len(raw))
		}
	}
	return c, nil
}

// cleanText drops control and bidirectional-override characters. A value
// over max is cut at a rune boundary when truncate is set and emptied
// otherwise: a shortened address is a different address.
func cleanText(v string, max int, truncate bool) string {
	v = strings.ToValidUTF8(v, "")
	v = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || r == ' ' || r == ' ' {
			return -1
		}
		return r
	}, v))
	if len(v) <= max {
		return v
	}
	if !truncate {
		return ""
	}
	for max > 0 && !utf8.RuneStart(v[max]) {
		max--
	}
	return v[:max]
}

// profiles keeps the display profiles in auth.db and the avatars under the
// cache directory (E-80 §2.5). Both may be deleted; the next login refills
// them.
type profiles struct {
	// provider is set when the installation asks for the profile scope, the
	// only one under which uni-auth names the login's provider (E-80 §2.9).
	provider bool
	db       *sql.DB
	dir      string
	fetcher  *pictureFetcher
	now      func() time.Time
	log      *slog.Logger

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
	slots  chan struct{}

	mu       sync.Mutex
	inflight map[string]bool
	// claim keeps drop from running between a download claiming the row
	// and renaming its file into place.
	claim sync.Mutex
}

func (p *profiles) close() {
	p.cancel()
	p.wg.Wait()
}

func (p *profiles) avatarPath(sub string) string {
	h := sha256.Sum256([]byte("shelf-avatar\x00" + sub))
	return filepath.Join(p.dir, hex.EncodeToString(h[:16])+".jpg")
}

// put stores a successful userinfo answer, missing fields included, and
// brings the avatar in line with its picture.
func (p *profiles) put(ctx context.Context, sub string, c userinfoClaims) error {
	var source string
	err := p.db.QueryRowContext(ctx, `SELECT avatar_source FROM user_profiles WHERE user_sub = ?`, sub).Scan(&source)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err := p.db.ExecContext(ctx, `INSERT INTO user_profiles
		(user_sub, email, email_verified, name, picture_url, login_provider, avatar_source, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, '', ?)
		ON CONFLICT(user_sub) DO UPDATE SET email = excluded.email, email_verified = excluded.email_verified,
		name = excluded.name, picture_url = excluded.picture_url, login_provider = excluded.login_provider,
		updated_at = excluded.updated_at`,
		sub, c.Email, c.EmailVerified, c.Name, c.Picture, c.LoginProvider, p.now().Unix()); err != nil {
		return err
	}
	if source != "" && source == c.Picture {
		if _, err := os.Stat(p.avatarPath(sub)); err == nil {
			return nil
		}
	}
	if err := p.dropAvatar(ctx, sub); err != nil {
		return err
	}
	if c.Picture == "" {
		return nil
	}
	if _, _, err := p.fetcher.check(c.Picture); err != nil {
		p.log.Warn("profile picture not stored", "sub", sub, "reason", err.Error())
		return nil
	}
	p.download(sub, c.Picture)
	return nil
}

// drop deletes sub's row and its avatar; a download finishing later finds no
// row to claim and leaves no file.
func (p *profiles) drop(ctx context.Context, sub string) error {
	p.claim.Lock()
	defer p.claim.Unlock()
	if _, err := p.db.ExecContext(ctx, `DELETE FROM user_profiles WHERE user_sub = ?`, sub); err != nil {
		return err
	}
	if err := os.Remove(p.avatarPath(sub)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// dropOrphanAvatars removes avatar files no profile row names. A download in
// progress writes a temporary name without the .jpg suffix and is left alone.
func (p *profiles) dropOrphanAvatars(ctx context.Context) error {
	p.claim.Lock()
	defer p.claim.Unlock()
	entries, err := os.ReadDir(p.dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	rows, err := p.db.QueryContext(ctx, `SELECT user_sub FROM user_profiles`)
	if err != nil {
		return err
	}
	named := map[string]bool{}
	for rows.Next() {
		var sub string
		if err := rows.Scan(&sub); err != nil {
			_ = rows.Close()
			return err
		}
		named[filepath.Base(p.avatarPath(sub))] = true
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}
	var first error
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".jpg") || named[name] {
			continue
		}
		if err := os.Remove(filepath.Join(p.dir, name)); err != nil && !errors.Is(err, os.ErrNotExist) && first == nil {
			first = err
		}
	}
	return first
}

func (p *profiles) dropAvatar(ctx context.Context, sub string) error {
	if err := os.Remove(p.avatarPath(sub)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	_, err := p.db.ExecContext(ctx, `UPDATE user_profiles SET avatar_source = '' WHERE user_sub = ?`, sub)
	return err
}

// download runs after the callback has answered, so a slow picture host
// never holds up a login.
func (p *profiles) download(sub, raw string) {
	p.mu.Lock()
	if p.inflight[sub] {
		p.mu.Unlock()
		return
	}
	select {
	case p.slots <- struct{}{}:
	default:
		p.mu.Unlock()
		p.log.Warn("profile picture not stored", "sub", sub, "reason", "downloads busy")
		return
	}
	p.inflight[sub] = true
	p.wg.Add(1)
	p.mu.Unlock()
	go func() {
		defer func() {
			<-p.slots
			p.wg.Done()
		}()
		for raw != "" {
			if err := p.store(sub, raw); err != nil {
				p.log.Warn("profile picture not stored", "sub", sub, "reason", pictureReason(err))
			}
			raw = p.next(sub, raw)
		}
	}()
}

// next is the picture a login stored while raw was downloading, or "" when
// there is none and the download is done. It runs under mu so that a put
// either sees this download still in flight and leaves its picture to this
// check, or sees it finished and starts its own.
func (p *profiles) next(sub, raw string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	var current, source string
	err := p.db.QueryRowContext(p.ctx, `SELECT picture_url, avatar_source FROM user_profiles WHERE user_sub = ?`, sub).
		Scan(&current, &source)
	if err == nil && current != "" && current != raw && current != source {
		if _, _, err := p.fetcher.check(current); err == nil {
			return current
		}
	}
	delete(p.inflight, sub)
	return ""
}

func pictureReason(err error) string {
	var pe pictureError
	if errors.As(err, &pe) {
		return pe.Error()
	}
	if errors.Is(err, context.Canceled) {
		return "server stopping"
	}
	return "storing the avatar failed"
}

func (p *profiles) store(sub, raw string) error {
	body, err := p.fetcher.fetch(p.ctx, raw)
	if err != nil {
		return err
	}
	img, err := reencodeAvatar(body)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(p.dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(p.dir, ".avatar-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(tmp.Name()) }()
	if _, err := tmp.Write(img); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	// The row is claimed only if the picture is still the one downloaded; a
	// login in between that changed it leaves this file unused.
	p.claim.Lock()
	defer p.claim.Unlock()
	res, err := p.db.ExecContext(p.ctx, `UPDATE user_profiles SET avatar_source = ? WHERE user_sub = ? AND picture_url = ?`,
		raw, sub, raw)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err
	}
	return os.Rename(tmp.Name(), p.avatarPath(sub))
}

func (p *profiles) get(ctx context.Context, sub string) (Profile, bool, error) {
	all, err := p.query(ctx, `WHERE user_sub = ?`, sub)
	if err != nil || len(all) == 0 {
		return Profile{}, false, err
	}
	return all[sub], true, nil
}

func (p *profiles) query(ctx context.Context, where string, args ...any) (map[string]Profile, error) {
	rows, err := p.db.QueryContext(ctx, `SELECT user_sub, email, email_verified, name, login_provider, avatar_source,
		updated_at FROM user_profiles `+where, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]Profile{}
	for rows.Next() {
		var sub, source string
		var pr Profile
		var at int64
		if err := rows.Scan(&sub, &pr.Email, &pr.EmailVerified, &pr.Name, &pr.LoginProvider, &source, &at); err != nil {
			return nil, err
		}
		if !p.provider {
			pr.LoginProvider = ""
		}
		pr.UpdatedAt = time.Unix(at, 0)
		if source != "" {
			_, err := os.Stat(p.avatarPath(sub))
			pr.HasAvatar = err == nil
		}
		out[sub] = pr
	}
	return out, rows.Err()
}

// ProfileEnabled reports whether the server collects display profiles.
func (s *Service) ProfileEnabled() bool { return s.profiles != nil }

// Profile is sub's stored display profile; ok is false when there is none or
// collection is off.
func (s *Service) Profile(ctx context.Context, sub string) (Profile, bool, error) {
	if s.profiles == nil {
		return Profile{}, false, nil
	}
	return s.profiles.get(ctx, sub)
}

// Profiles is every stored display profile by sub; nil when collection is off.
func (s *Service) Profiles(ctx context.Context) (map[string]Profile, error) {
	if s.profiles == nil {
		return nil, nil
	}
	return s.profiles.query(ctx, "")
}

// Avatar opens sub's stored avatar, a JPEG this server encoded.
func (s *Service) Avatar(ctx context.Context, sub string) (*os.File, error) {
	pr, ok, err := s.Profile(ctx, sub)
	if err != nil {
		return nil, err
	}
	if !ok || !pr.HasAvatar {
		return nil, os.ErrNotExist
	}
	return os.Open(s.profiles.avatarPath(sub))
}

// refreshProfile runs after a successful login. A failed userinfo keeps the
// stored profile; nothing here can fail the login.
func (s *Service) refreshProfile(ctx context.Context, m *metadata, sub, accessToken string) {
	if s.profiles == nil {
		return
	}
	c, err := s.userinfo(ctx, m, sub, accessToken)
	if err != nil {
		s.log.Warn("profile not refreshed", "sub", sub, "reason", err.Error())
		return
	}
	if err := s.profiles.put(ctx, sub, c); err != nil {
		s.log.Warn("profile not stored", "sub", sub, "reason", "auth.db write failed")
	}
}
