package oidc

import (
	"context"
	"errors"
	"net/http"
	"time"
)

// MaxAppTokens is how many app tokens one user may hold (ruling E-76 §6).
const MaxAppTokens = 10

// The table is there in every oidc-mode auth.db, not only while opds.enabled
// is on: removing a member must reach the tokens they made while it was.
// AUTOINCREMENT keeps a stale revoke from hitting a later token.
const appTokenSchema = `
CREATE TABLE IF NOT EXISTS app_tokens (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    user_sub   TEXT NOT NULL,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS app_tokens_user ON app_tokens (user_sub);
`

var (
	ErrAppTokenLimit = errors.New("oidc: this user holds the most app tokens allowed")
	ErrNoAppToken    = errors.New("oidc: this user has no such app token")
)

// AppToken is one app token as its owner may see it: never the value.
type AppToken struct {
	ID        int64
	Name      string
	CreatedAt time.Time
}

// CreateAppToken makes a token for sub (amendment A-27). value is returned
// here and nowhere else: auth.db keeps its sha256 only. Whether sub is allowed
// in is the caller's check.
func (s *Service) CreateAppToken(ctx context.Context, sub, name string) (t AppToken, value string, err error) {
	value = randomToken()
	now := s.now().Unix()
	res, err := s.store.db.ExecContext(ctx, `INSERT INTO app_tokens (token_hash, user_sub, name, created_at)
		SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM app_tokens WHERE user_sub = ?) < ?`,
		hashID(value), sub, name, now, sub, MaxAppTokens)
	if err != nil {
		return AppToken{}, "", err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return AppToken{}, "", errors.Join(err, ErrAppTokenLimit)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return AppToken{}, "", err
	}
	return AppToken{ID: id, Name: name, CreatedAt: time.Unix(now, 0)}, value, nil
}

// AppTokens is sub's tokens, newest first.
func (s *Service) AppTokens(ctx context.Context, sub string) ([]AppToken, error) {
	rows, err := s.store.db.QueryContext(ctx, `SELECT id, name, created_at FROM app_tokens WHERE user_sub = ? ORDER BY id DESC`, sub)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []AppToken
	for rows.Next() {
		var t AppToken
		var created int64
		if err := rows.Scan(&t.ID, &t.Name, &created); err != nil {
			return nil, err
		}
		t.CreatedAt = time.Unix(created, 0)
		out = append(out, t)
	}
	return out, rows.Err()
}

// RevokeAppToken deletes one of sub's own tokens.
func (s *Service) RevokeAppToken(ctx context.Context, sub string, id int64) error {
	res, err := s.store.db.ExecContext(ctx, `DELETE FROM app_tokens WHERE id = ? AND user_sub = ?`, id, sub)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return errors.Join(err, ErrNoAppToken)
	}
	return nil
}

// DropAppTokens deletes every token of a sub who is being removed.
func (s *Service) DropAppTokens(ctx context.Context, sub string) error {
	_, err := s.store.db.ExecContext(ctx, `DELETE FROM app_tokens WHERE user_sub = ?`, sub)
	return err
}

// DropAppTokensBefore deletes the tokens each sub made before it was removed
// (a Unix time). An older version of this program removes a member without
// knowing app_tokens, and adding the member again would revive them.
func (s *Service) DropAppTokensBefore(ctx context.Context, removed map[string]int64) error {
	for sub, at := range removed {
		if _, err := s.store.db.ExecContext(ctx, `DELETE FROM app_tokens WHERE user_sub = ? AND created_at < ?`, sub, at); err != nil {
			return err
		}
	}
	return nil
}

// AppTokenUser is the user whose token the request carries as its HTTP Basic
// password, or "" when there is none or its owner is not allowed in now. The
// user name is ignored: the value alone names the owner. There is no attempt
// limit, because 256 random bits cannot be guessed (ruling E-76 §2.7).
func (s *Service) AppTokenUser(r *http.Request) (string, error) {
	_, value, ok := r.BasicAuth()
	if !ok || value == "" {
		return "", nil
	}
	sub, err := s.store.appTokenSub(r.Context(), hashID(value))
	if err != nil || !s.Allowed(r.Context(), sub) {
		return "", err
	}
	return sub, nil
}
