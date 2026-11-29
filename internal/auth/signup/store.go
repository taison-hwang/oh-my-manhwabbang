// Package signup keeps the signup requests and per-user notifications of
// ruling E-81 in auth.db. It decides nothing about who is allowed in: the
// caller turns an approval into a member and names the admins to notify.
package signup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"time"
)

// The limits of spec signup-approval.md D14 and D16.
const (
	MaxPending              = 50
	PendingTTL              = 30 * 24 * time.Hour
	NotificationTTL         = 90 * 24 * time.Hour
	MaxNotificationsPerUser = 200
)

// AUTOINCREMENT keeps ids from being reused: a notification names its request
// by id, and a reused id would point an old notification at a new request.
const schema = `
CREATE TABLE IF NOT EXISTS signup_requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    sub          TEXT NOT NULL UNIQUE,
    state        TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected')),
    requested_at INTEGER NOT NULL,
    decided_at   INTEGER NOT NULL DEFAULT 0,
    decided_by   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS signup_requests_pending ON signup_requests (state, requested_at);
CREATE TABLE IF NOT EXISTS notifications (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_sub TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('signup_received', 'signup_approved', 'signup_rejected')),
    request_id    INTEGER NOT NULL,
    subject_sub   TEXT NOT NULL,
    ended         TEXT NOT NULL DEFAULT '' CHECK (ended IN ('', 'withdrawn', 'approved', 'rejected')),
    ended_by      TEXT NOT NULL DEFAULT '',
    ended_at      INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    seen_at       INTEGER NOT NULL DEFAULT 0,
    hidden_at     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS notifications_recipient ON notifications (recipient_sub, id);
CREATE INDEX IF NOT EXISTS notifications_request ON notifications (request_id);
`

// State is where a request stands. A withdrawn or expired request is deleted.
type State string

const (
	Pending  State = "pending"
	Approved State = "approved"
	Rejected State = "rejected"
)

// Kind is what a notification announces.
type Kind string

const (
	SignupReceived Kind = "signup_received" // to each admin
	SignupApproved Kind = "signup_approved" // to the applicant
	SignupRejected Kind = "signup_rejected" // to the applicant
)

// RequestStatus is where the request a SignupReceived notification announced
// stands now. Result notifications carry StatusNone.
type RequestStatus int

const (
	StatusNone RequestStatus = iota
	StatusPending
	StatusDecided
	StatusWithdrawn
	StatusGone // expired, or replaced by a later request of the same sub
)

var (
	ErrFull           = errors.New("signup: the pending requests are at their limit")
	ErrRejected       = errors.New("signup: this account's request was rejected")
	ErrAlreadyDecided = errors.New("signup: the request is no longer pending")
	ErrNotFound       = errors.New("signup: no such request or notification")
	ErrNotRejected    = errors.New("signup: the request is not rejected")
)

// Request is one sub's request. DecidedAt and DecidedBy are set once it is
// approved or rejected.
type Request struct {
	ID          int64
	Sub         string
	State       State
	RequestedAt time.Time
	DecidedAt   time.Time
	DecidedBy   string
}

// Notification is one row of a recipient's list. Action, DecidedBy and
// DecidedAt are set when Status is StatusDecided.
type Notification struct {
	ID        int64
	Kind      Kind
	Subject   string
	CreatedAt time.Time
	Seen      bool
	Status    RequestStatus
	Action    State
	DecidedBy string
	DecidedAt time.Time
}

// Store is safe for concurrent use; every change is one transaction.
type Store struct {
	db  *sql.DB
	now func() time.Time
}

// Open creates the two tables in db (auth.db) if they are missing.
func Open(ctx context.Context, db *sql.DB, now func() time.Time) (*Store, error) {
	if _, err := db.ExecContext(ctx, schema); err != nil {
		return nil, fmt.Errorf("initialising auth.db signup tables: %w", err)
	}
	return &Store{db: db, now: now}, nil
}

// Key names the request in user.db's audit trail. The id alone could repeat
// after auth.db is deleted; the request time makes that moot.
func (r Request) Key() string {
	return "signup:" + strconv.FormatInt(r.ID, 10) + ":" + strconv.FormatInt(r.RequestedAt.Unix(), 10)
}

// mayResubmit is the one place that decides whether a sub with a decided
// request may ask again (spec S4): a rejection stands until Lift, and an
// approved sub — a member removed since — may.
func mayResubmit(s State) error {
	if s == Rejected {
		return ErrRejected
	}
	return nil
}

func (s *Store) tx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func getRequest(ctx context.Context, q querier, sub string) (Request, bool, error) {
	var r Request
	var state string
	var requested, decided int64
	err := q.QueryRowContext(ctx, `SELECT id, sub, state, requested_at, decided_at, decided_by
		FROM signup_requests WHERE sub = ?`, sub).Scan(&r.ID, &r.Sub, &state, &requested, &decided, &r.DecidedBy)
	if errors.Is(err, sql.ErrNoRows) {
		return Request{}, false, nil
	}
	if err != nil {
		return Request{}, false, err
	}
	r.State, r.RequestedAt, r.DecidedAt = State(state), time.Unix(requested, 0), timeOrZero(decided)
	return r, true, nil
}

// Get is sub's request, if it has one.
func (s *Store) Get(ctx context.Context, sub string) (Request, bool, error) {
	return getRequest(ctx, s.db, sub)
}

// List is every stored request, newest first.
func (s *Store) List(ctx context.Context) ([]Request, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, sub, state, requested_at, decided_at, decided_by
		FROM signup_requests ORDER BY requested_at DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []Request
	for rows.Next() {
		var r Request
		var state string
		var requested, decided int64
		if err := rows.Scan(&r.ID, &r.Sub, &state, &requested, &decided, &r.DecidedBy); err != nil {
			return nil, err
		}
		r.State, r.RequestedAt, r.DecidedAt = State(state), time.Unix(requested, 0), timeOrZero(decided)
		out = append(out, r)
	}
	return out, rows.Err()
}

// Submit records sub's request and notifies each of admins once. A sub that
// already has a pending request gets that request back with created false
// and nobody is notified again.
func (s *Store) Submit(ctx context.Context, sub string, admins []string) (r Request, created bool, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		old, ok, err := getRequest(ctx, tx, sub)
		if err != nil {
			return err
		}
		if ok && old.State == Pending {
			r = old
			return nil
		}
		if ok {
			if err := mayResubmit(old.State); err != nil {
				return err
			}
			if err := dropDecided(ctx, tx, old); err != nil {
				return err
			}
		}
		var pending int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM signup_requests WHERE state = 'pending'`).Scan(&pending); err != nil {
			return err
		}
		if pending >= MaxPending {
			return ErrFull
		}
		now := s.now()
		res, err := tx.ExecContext(ctx, `INSERT INTO signup_requests (sub, state, requested_at) VALUES (?, 'pending', ?)`, sub, now.Unix())
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		seen := map[string]bool{}
		for _, admin := range admins {
			if admin == "" || seen[admin] {
				continue
			}
			seen[admin] = true
			if err := notify(ctx, tx, admin, SignupReceived, id, sub, now); err != nil {
				return err
			}
		}
		r, created = Request{ID: id, Sub: sub, State: Pending, RequestedAt: time.Unix(now.Unix(), 0)}, true
		return nil
	})
	if err != nil {
		return Request{}, false, err
	}
	return r, created, nil
}

// dropDecided deletes a decided request. The admins' notifications of it read
// its decision from its row, so they keep a copy first.
func dropDecided(ctx context.Context, tx *sql.Tx, old Request) error {
	if _, err := tx.ExecContext(ctx, `UPDATE notifications SET ended = ?, ended_by = ?, ended_at = ?
		WHERE request_id = ? AND kind = ?`, string(old.State), old.DecidedBy, unixOrZero(old.DecidedAt),
		old.ID, string(SignupReceived)); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM signup_requests WHERE id = ?`, old.ID)
	return err
}

// Lift deletes sub's rejected request, so sub may ask again (spec §4.2).
func (s *Store) Lift(ctx context.Context, sub string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		cur, ok, err := getRequest(ctx, tx, sub)
		switch {
		case err != nil:
			return err
		case !ok:
			return ErrNotFound
		case cur.State != Rejected:
			return ErrNotRejected
		}
		return dropDecided(ctx, tx, cur)
	})
}

func notify(ctx context.Context, tx *sql.Tx, to string, kind Kind, requestID int64, subject string, at time.Time) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO notifications (recipient_sub, kind, request_id, subject_sub, created_at)
		VALUES (?, ?, ?, ?, ?)`, to, string(kind), requestID, subject, at.Unix())
	return err
}

// Approve marks sub's pending request approved by by and tells the applicant.
// Making sub a member is the caller's.
func (s *Store) Approve(ctx context.Context, sub, by string) (Request, error) {
	return s.decide(ctx, sub, by, Approved, SignupApproved)
}

// Reject marks sub's pending request rejected by by and tells the applicant.
func (s *Store) Reject(ctx context.Context, sub, by string) (Request, error) {
	return s.decide(ctx, sub, by, Rejected, SignupRejected)
}

func (s *Store) decide(ctx context.Context, sub, by string, to State, kind Kind) (Request, error) {
	var r Request
	err := s.tx(ctx, func(tx *sql.Tx) error {
		cur, ok, err := getRequest(ctx, tx, sub)
		switch {
		case err != nil:
			return err
		case !ok:
			return ErrNotFound
		case cur.State != Pending:
			return ErrAlreadyDecided
		}
		now := s.now()
		if _, err := tx.ExecContext(ctx, `UPDATE signup_requests SET state = ?, decided_at = ?, decided_by = ? WHERE id = ?`,
			string(to), now.Unix(), by, cur.ID); err != nil {
			return err
		}
		if err := notify(ctx, tx, sub, kind, cur.ID, sub, now); err != nil {
			return err
		}
		r = cur
		r.State, r.DecidedAt, r.DecidedBy = to, time.Unix(now.Unix(), 0), by
		return nil
	})
	return r, err
}

// Withdraw deletes sub's pending request; the admins' notifications of it
// then read as withdrawn.
func (s *Store) Withdraw(ctx context.Context, sub string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		cur, ok, err := getRequest(ctx, tx, sub)
		switch {
		case err != nil:
			return err
		case !ok:
			return ErrNotFound
		case cur.State != Pending:
			return ErrAlreadyDecided
		}
		if _, err := tx.ExecContext(ctx, `UPDATE notifications SET ended = 'withdrawn' WHERE request_id = ? AND kind = ?`,
			cur.ID, string(SignupReceived)); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM signup_requests WHERE id = ?`, cur.ID)
		return err
	})
}

// Notifications is recipient's list, newest first, without the hidden ones,
// and how many of them are unread. A SignupReceived notification counts only
// while its request is pending.
func (s *Store) Notifications(ctx context.Context, recipient string) ([]Notification, int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT n.id, n.kind, n.subject_sub, n.created_at, n.seen_at, n.ended,
		n.ended_by, n.ended_at, r.state, r.decided_at, r.decided_by
		FROM notifications n LEFT JOIN signup_requests r ON r.id = n.request_id
		WHERE n.recipient_sub = ? AND n.hidden_at = 0
		ORDER BY n.created_at DESC, n.id DESC`, recipient)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = rows.Close() }()
	var out []Notification
	unread := 0
	for rows.Next() {
		var n Notification
		var kind, ended, endedBy string
		var created, seen, endedAt int64
		var state, decidedBy sql.NullString
		var decidedAt sql.NullInt64
		if err := rows.Scan(&n.ID, &kind, &n.Subject, &created, &seen, &ended, &endedBy, &endedAt, &state, &decidedAt, &decidedBy); err != nil {
			return nil, 0, err
		}
		n.Kind, n.CreatedAt, n.Seen = Kind(kind), time.Unix(created, 0), seen != 0
		if n.Kind == SignupReceived {
			switch {
			case ended == "withdrawn":
				n.Status = StatusWithdrawn
			case ended != "":
				n.Status, n.Action, n.DecidedBy, n.DecidedAt = StatusDecided, State(ended), endedBy, timeOrZero(endedAt)
			case !state.Valid:
				n.Status = StatusGone
			case State(state.String) == Pending:
				n.Status = StatusPending
			default:
				n.Status, n.Action, n.DecidedBy, n.DecidedAt = StatusDecided, State(state.String), decidedBy.String, timeOrZero(decidedAt.Int64)
			}
		}
		if !n.Seen && (n.Kind != SignupReceived || n.Status == StatusPending) {
			unread++
		}
		out = append(out, n)
	}
	return out, unread, rows.Err()
}

// MarkSeen marks recipient's notifications up to and including upTo as seen.
// upTo must be one of recipient's own notifications.
func (s *Store) MarkSeen(ctx context.Context, recipient string, upTo int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := own(ctx, tx, recipient, upTo); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE notifications SET seen_at = ? WHERE recipient_sub = ? AND id <= ? AND seen_at = 0`,
			s.now().Unix(), recipient, upTo)
		return err
	})
}

// Hide takes one of recipient's notifications off recipient's list. It does
// not change the request or anybody else's list.
func (s *Store) Hide(ctx context.Context, recipient string, id int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := own(ctx, tx, recipient, id); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE notifications SET hidden_at = ? WHERE id = ? AND hidden_at = 0`, s.now().Unix(), id)
		return err
	})
}

func own(ctx context.Context, tx *sql.Tx, recipient string, id int64) error {
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM notifications WHERE id = ? AND recipient_sub = ?`, id, recipient).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// Sweep deletes pending requests past PendingTTL, reporting their subs, notifications past
// NotificationTTL and each recipient's notifications beyond the newest
// MaxNotificationsPerUser. Decided requests stay: they are the record.
func (s *Store) Sweep(ctx context.Context) (expired []string, err error) {
	now := s.now()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		expired = nil
		rows, err := tx.QueryContext(ctx, `DELETE FROM signup_requests WHERE state = 'pending' AND requested_at <= ?
			RETURNING sub`, now.Add(-PendingTTL).Unix())
		if err != nil {
			return err
		}
		for rows.Next() {
			var sub string
			if err := rows.Scan(&sub); err != nil {
				_ = rows.Close()
				return err
			}
			expired = append(expired, sub)
		}
		if err := rows.Close(); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM notifications WHERE created_at <= ?`,
			now.Add(-NotificationTTL).Unix()); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM notifications WHERE id IN (
			SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY recipient_sub ORDER BY created_at DESC, id DESC) AS rn
			FROM notifications) WHERE rn > ?)`, MaxNotificationsPerUser)
		return err
	})
	if err != nil {
		return nil, err
	}
	return expired, nil
}

func unixOrZero(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

func timeOrZero(v int64) time.Time {
	if v == 0 {
		return time.Time{}
	}
	return time.Unix(v, 0)
}
