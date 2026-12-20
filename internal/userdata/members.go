package userdata

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// ErrMemberExists reports an add of a sub that already is a member.
var ErrMemberExists = errors.New("userdata: already a member")

const (
	// MaxSubLen and MaxNoteLen are the input rules of ruling E-79 (spec MC-14).
	MaxSubLen  = 128
	MaxNoteLen = 40
)

// Member is one row of the allow list kept in user.db.
type Member struct {
	Sub     string
	Note    string
	Admin   bool
	AddedBy string
	AddedAt int64
}

// AuditEntry is one change to the allow list.
type AuditEntry struct {
	ID     int64
	At     int64
	Actor  string
	Action string // add | remove | grant_admin | revoke_admin | approve_signup | reject_signup
	Target string
	Detail string
}

// ValidMemberSub reports whether s may be stored: 1–128 characters of letters,
// digits and `-_.:`.
func ValidMemberSub(s string) bool {
	if s == "" || len(s) > MaxSubLen {
		return false
	}
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', strings.ContainsRune("-_.:", r):
		default:
			return false
		}
	}
	return true
}

// MemberRole reads sub's row. member is false for a sub that is not in the
// table.
func (db *DB) MemberRole(ctx context.Context, sub string) (member, admin bool, err error) {
	var a int
	switch err := db.sqldb.QueryRowContext(ctx, `SELECT admin FROM members WHERE sub = ?`, sub).Scan(&a); {
	case err == nil:
		return true, a != 0, nil
	case errors.Is(err, sql.ErrNoRows):
		return false, false, nil
	default:
		return false, false, fmt.Errorf("reading member %q: %w", sub, err)
	}
}

// ListMembers returns every row, oldest first.
func (db *DB) ListMembers(ctx context.Context) ([]Member, error) {
	rows, err := db.sqldb.QueryContext(ctx, `SELECT sub, note, admin, added_by, added_at FROM members ORDER BY added_at, sub`)
	if err != nil {
		return nil, fmt.Errorf("listing members: %w", err)
	}
	defer rows.Close()
	var out []Member
	for rows.Next() {
		var m Member
		var a int
		if err := rows.Scan(&m.Sub, &m.Note, &a, &m.AddedBy, &m.AddedAt); err != nil {
			return nil, fmt.Errorf("scanning members: %w", err)
		}
		m.Admin = a != 0
		out = append(out, m)
	}
	return out, rows.Err()
}

// ListAudit returns the newest limit entries, newest first.
func (db *DB) ListAudit(ctx context.Context, limit int) ([]AuditEntry, error) {
	rows, err := db.sqldb.QueryContext(ctx,
		`SELECT id, at, actor_sub, action, target, detail FROM member_audit ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("listing the member audit: %w", err)
	}
	defer rows.Close()
	var out []AuditEntry
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.Detail); err != nil {
			return nil, fmt.Errorf("scanning the member audit: %w", err)
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// AddMember inserts sub as a plain member and records it, in one transaction.
func (db *DB) AddMember(ctx context.Context, actor, sub, note string) error {
	if !ValidMemberSub(sub) || utf8.RuneCountInString(note) > MaxNoteLen || actor == "" {
		return fmt.Errorf("userdata: member sub or note rejected: %w", ErrInvalidArgument)
	}
	now := db.now().Unix()
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx,
			`INSERT INTO members (sub, note, admin, added_by, added_at) VALUES (?,?,0,?,?) ON CONFLICT(sub) DO NOTHING`,
			sub, note, actor, now)
		if err != nil {
			return fmt.Errorf("adding member %q: %w", sub, err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrMemberExists
		}
		return audit(ctx, tx, now, actor, "add", sub, note)
	})
}

// AddMemberForSignup is a direct add that ends a signup request (spec §4.2):
// the member, its add row with the note, and the request's keyed
// approve_signup row as auth.db recorded the decision, in one transaction,
// so a later approve of the request finds it complete. ErrMemberExists when
// sub is already a member.
func (db *DB) AddMemberForSignup(ctx context.Context, actor, sub, note, key, decider string, at int64) error {
	if !ValidMemberSub(sub) || utf8.RuneCountInString(note) > MaxNoteLen || actor == "" || key == "" || decider == "" {
		return fmt.Errorf("userdata: member sub, note, actor or key rejected: %w", ErrInvalidArgument)
	}
	now := db.now().Unix()
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx,
			`INSERT INTO members (sub, note, admin, added_by, added_at) VALUES (?,?,0,?,?) ON CONFLICT(sub) DO NOTHING`,
			sub, note, actor, now)
		if err != nil {
			return fmt.Errorf("adding member %q: %w", sub, err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrMemberExists
		}
		if err := audit(ctx, tx, now, actor, "add", sub, note); err != nil {
			return err
		}
		return audit(ctx, tx, at, decider, "approve_signup", sub, key)
	})
}

// RecordSignupApproval is the user.db half of a signup approval (ruling
// E-81), written as the decision auth.db recorded: decider and time come from
// there, not from whoever completes it. sub becomes a plain member with an
// `add` row, or, when it already is one (configMember says so for the
// configuration's lists), an `approve_signup` row records the decision. Either
// row carries the request's key as its detail, so HasAudit tells a completed
// approval from an interrupted one by what was written, not by who is a
// member now.
func (db *DB) RecordSignupApproval(ctx context.Context, decider, sub, key string, at int64, configMember bool) error {
	if !ValidMemberSub(sub) || decider == "" || key == "" {
		return fmt.Errorf("userdata: approval sub, decider or key rejected: %w", ErrInvalidArgument)
	}
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		if !configMember {
			res, err := tx.ExecContext(ctx,
				`INSERT INTO members (sub, note, admin, added_by, added_at) VALUES (?,'',0,?,?) ON CONFLICT(sub) DO NOTHING`,
				sub, decider, at)
			if err != nil {
				return fmt.Errorf("adding member %q: %w", sub, err)
			}
			if n, _ := res.RowsAffected(); n == 1 {
				return audit(ctx, tx, at, decider, "add", sub, key)
			}
		}
		return audit(ctx, tx, at, decider, "approve_signup", sub, key)
	})
}

// RecordSignupRejection is the user.db half of a signup rejection, written as
// the decision auth.db recorded, with the request's key as the detail.
func (db *DB) RecordSignupRejection(ctx context.Context, decider, sub, key string, at int64) error {
	if !ValidMemberSub(sub) || decider == "" || key == "" {
		return fmt.Errorf("userdata: rejection sub, decider or key rejected: %w", ErrInvalidArgument)
	}
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		return audit(ctx, tx, at, decider, "reject_signup", sub, key)
	})
}

// RecordSignupClear audits an admin lifting a signup rejection (spec §4.2),
// once per request key: a retry after the auth.db half failed adds no row.
func (db *DB) RecordSignupClear(ctx context.Context, actor, sub, key string) error {
	if !ValidMemberSub(sub) || actor == "" || key == "" {
		return fmt.Errorf("userdata: clear sub, actor or key rejected: %w", ErrInvalidArgument)
	}
	now := db.now().Unix()
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		var one int
		err := tx.QueryRowContext(ctx, `SELECT 1 FROM member_audit WHERE action = 'clear_signup_rejection'
			AND target = ? AND detail = ? LIMIT 1`, sub, key).Scan(&one)
		if err == nil {
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("reading the member audit: %w", err)
		}
		return audit(ctx, tx, now, actor, "clear_signup_rejection", sub, key)
	})
}

// AdminSubs is every member marked admin.
func (db *DB) AdminSubs(ctx context.Context) ([]string, error) {
	rows, err := db.sqldb.QueryContext(ctx, `SELECT sub FROM members WHERE admin = 1 ORDER BY sub`)
	if err != nil {
		return nil, fmt.Errorf("listing admins: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var sub string
		if err := rows.Scan(&sub); err != nil {
			return nil, fmt.Errorf("listing admins: %w", err)
		}
		out = append(out, sub)
	}
	return out, rows.Err()
}

// AddedAfterRejection reports whether sub was added as a member after the
// `reject_signup` row of the request key: that add lifts the rejection
// (spec §4.2). Audit ids order the rows even within one second.
func (db *DB) AddedAfterRejection(ctx context.Context, sub, key string) (bool, error) {
	var one int
	switch err := db.sqldb.QueryRowContext(ctx, `SELECT 1 FROM member_audit WHERE action = 'add' AND target = ?
		AND id > (SELECT max(id) FROM member_audit WHERE action = 'reject_signup' AND target = ? AND detail = ?) LIMIT 1`,
		sub, sub, key).Scan(&one); {
	case err == nil:
		return true, nil
	case errors.Is(err, sql.ErrNoRows):
		return false, nil
	default:
		return false, fmt.Errorf("reading the member audit: %w", err)
	}
}

// HasAudit reports whether the audit trail holds a row of action on target
// with exactly detail.
func (db *DB) HasAudit(ctx context.Context, action, target, detail string) (bool, error) {
	var one int
	switch err := db.sqldb.QueryRowContext(ctx,
		`SELECT 1 FROM member_audit WHERE action = ? AND target = ? AND detail = ? LIMIT 1`,
		action, target, detail).Scan(&one); {
	case err == nil:
		return true, nil
	case errors.Is(err, sql.ErrNoRows):
		return false, nil
	default:
		return false, fmt.Errorf("reading the member audit: %w", err)
	}
}

// RemoveMember deletes sub's row and records it. ErrNotFound when there is none.
func (db *DB) RemoveMember(ctx context.Context, actor, sub string) error {
	now := db.now().Unix()
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM members WHERE sub = ?`, sub)
		if err != nil {
			return fmt.Errorf("removing member %q: %w", sub, err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return audit(ctx, tx, now, actor, "remove", sub, "")
	})
}

// LastRemovals is when each sub that was ever removed was last removed (a
// Unix time).
func (db *DB) LastRemovals(ctx context.Context) (map[string]int64, error) {
	rows, err := db.sqldb.QueryContext(ctx, `SELECT target, max(at) FROM member_audit WHERE action = 'remove' GROUP BY target`)
	if err != nil {
		return nil, fmt.Errorf("reading the member audit: %w", err)
	}
	defer func() { _ = rows.Close() }()
	out := map[string]int64{}
	for rows.Next() {
		var sub string
		var at int64
		if err := rows.Scan(&sub, &at); err != nil {
			return nil, fmt.Errorf("reading the member audit: %w", err)
		}
		out[sub] = at
	}
	return out, rows.Err()
}

// SetMemberAdmin flips the admin mark of an existing member and records it.
func (db *DB) SetMemberAdmin(ctx context.Context, actor, sub string, admin bool) error {
	now := db.now().Unix()
	flag, action := 0, "revoke_admin"
	if admin {
		flag, action = 1, "grant_admin"
	}
	return db.writeTx(ctx, func(ctx context.Context, tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE members SET admin = ? WHERE sub = ?`, flag, sub)
		if err != nil {
			return fmt.Errorf("updating member %q: %w", sub, err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return audit(ctx, tx, now, actor, action, sub, "")
	})
}

func audit(ctx context.Context, tx *sql.Tx, at int64, actor, action, target, detail string) error {
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO member_audit (at, actor_sub, action, target, detail) VALUES (?,?,?,?,?)`,
		at, actor, action, target, detail); err != nil {
		return fmt.Errorf("recording member audit: %w", err)
	}
	return nil
}
