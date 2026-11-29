package signup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

// openDB opens a file the way auth.db is opened (internal/auth/oidc/store.go):
// one connection, rollback journal, immediate transactions.
func openDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	q := url.Values{}
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "journal_mode(DELETE)")
	q.Set("_txlock", "immediate")
	db, err := sql.Open("sqlite", "file://"+filepath.ToSlash(path)+"?"+q.Encode())
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func newStore(t *testing.T) (*Store, *clock, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "auth.db")
	c := &clock{t: time.Date(2026, 11, 27, 12, 0, 0, 0, time.UTC)}
	s, err := Open(context.Background(), openDB(t, path), c.now)
	if err != nil {
		t.Fatal(err)
	}
	return s, c, path
}

// ok1 and ok2 unwrap a result whose error a test does not expect; a panic
// fails the test like t.Fatal.
func ok1[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func count(t *testing.T, s *Store, query string, args ...any) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func notes(t *testing.T, s *Store, who string) ([]Notification, int) {
	t.Helper()
	ns, unread, err := s.Notifications(context.Background(), who)
	if err != nil {
		t.Fatal(err)
	}
	return ns, unread
}

var ctx = context.Background()

func TestSubmit_oneRequestPerSubEvenWhenConcurrent(t *testing.T) {
	s, _, path := newStore(t)
	other := ok1(Open(ctx, openDB(t, path), s.now))
	var wg sync.WaitGroup
	errs := make(chan error, 16)
	for i := range 16 {
		st := s
		if i%2 == 1 {
			st = other
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, err := st.Submit(ctx, "applicant", []string{"admin-a", "admin-b"})
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if n := count(t, s, `SELECT count(*) FROM signup_requests WHERE sub = 'applicant'`); n != 1 {
		t.Fatalf("requests for one sub = %d, want 1", n)
	}
	if n := count(t, s, `SELECT count(*) FROM notifications`); n != 2 {
		t.Fatalf("notifications = %d, want one per admin (2): a repeated submit must not add any", n)
	}
}

func TestSubmit_repeatReportsTheExistingRequest(t *testing.T) {
	s, c, _ := newStore(t)
	first, created := ok2(s.Submit(ctx, "applicant", []string{"admin"}))
	if !created || first.State != Pending {
		t.Fatalf("first submit: created=%v state=%v", created, first.State)
	}
	c.add(time.Hour)
	again, created := ok2(s.Submit(ctx, "applicant", []string{"admin", "admin-2"}))
	if created || again.ID != first.ID || !again.RequestedAt.Equal(first.RequestedAt) {
		t.Fatalf("repeat submit: created=%v request=%+v, want the first one %+v", created, again, first)
	}
	if ns, _ := notes(t, s, "admin-2"); len(ns) != 0 {
		t.Fatalf("an admin named only on the repeat got %d notifications", len(ns))
	}
}

func ok2[A, B any](a A, b B, err error) (A, B) {
	if err != nil {
		panic(err)
	}
	return a, b
}

func TestSubmit_fiftyPendingIsTheLimit(t *testing.T) {
	s, _, _ := newStore(t)
	for i := range MaxPending {
		ok2(s.Submit(ctx, fmt.Sprintf("p%02d", i), []string{"admin"}))
	}
	_, _, err := s.Submit(ctx, "one-too-many", []string{"admin"})
	if !errors.Is(err, ErrFull) {
		t.Fatalf("51st pending: err = %v, want ErrFull", err)
	}
	if _, ok := ok2(s.Get(ctx, "one-too-many")); ok {
		t.Fatal("a refused request was stored")
	}
	if n := count(t, s, `SELECT count(*) FROM notifications WHERE subject_sub = 'one-too-many'`); n != 0 {
		t.Fatalf("a refused request made %d notifications", n)
	}
	// Decided and withdrawn requests do not count.
	ok1(s.Approve(ctx, "p00", "admin"))
	ok1(s.Reject(ctx, "p01", "admin"))
	if err := s.Withdraw(ctx, "p02"); err != nil {
		t.Fatal(err)
	}
	for _, sub := range []string{"n1", "n2", "n3"} {
		if _, _, err := s.Submit(ctx, sub, nil); err != nil {
			t.Fatalf("submit %s after three left the pending set: %v", sub, err)
		}
	}
	if _, _, err := s.Submit(ctx, "n4", nil); !errors.Is(err, ErrFull) {
		t.Fatalf("n4: err = %v, want ErrFull", err)
	}
}

func TestDecide_recordsActionDeciderAndTime(t *testing.T) {
	for _, tc := range []struct {
		name   string
		decide func(*Store, context.Context, string, string) (Request, error)
		state  State
		kind   Kind
	}{
		{"approve", (*Store).Approve, Approved, SignupApproved},
		{"reject", (*Store).Reject, Rejected, SignupRejected},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, c, _ := newStore(t)
			ok2(s.Submit(ctx, "applicant", []string{"admin-a", "admin-b"}))
			c.add(2 * time.Hour)
			at := c.now()
			r := ok1(tc.decide(s, ctx, "applicant", "admin-b"))
			got, _ := ok2(s.Get(ctx, "applicant"))
			for _, x := range []Request{r, got} {
				if x.State != tc.state || x.DecidedBy != "admin-b" || !x.DecidedAt.Equal(at) {
					t.Fatalf("decision record = %+v, want %s by admin-b at %v", x, tc.state, at)
				}
			}
			ns, unread := notes(t, s, "applicant")
			if len(ns) != 1 || ns[0].Kind != tc.kind || unread != 1 {
				t.Fatalf("applicant notifications = %+v (unread %d), want one %s", ns, unread, tc.kind)
			}
			// Deciding again changes nothing.
			before := dump(t, s)
			for _, again := range []func(*Store, context.Context, string, string) (Request, error){(*Store).Approve, (*Store).Reject} {
				if _, err := again(s, ctx, "applicant", "admin-a"); !errors.Is(err, ErrAlreadyDecided) {
					t.Fatalf("second decision: err = %v, want ErrAlreadyDecided", err)
				}
			}
			if err := s.Withdraw(ctx, "applicant"); !errors.Is(err, ErrAlreadyDecided) {
				t.Fatalf("withdraw after decision: err = %v, want ErrAlreadyDecided", err)
			}
			if after := dump(t, s); after != before {
				t.Fatalf("a refused change wrote:\nbefore %s\nafter  %s", before, after)
			}
		})
	}
}

// dump is every row of both tables, to show that a refused call wrote nothing.
func dump(t *testing.T, s *Store) string {
	t.Helper()
	var out string
	for _, q := range []string{
		`SELECT id, sub, state, requested_at, decided_at, decided_by FROM signup_requests ORDER BY id`,
		`SELECT id, recipient_sub, kind, request_id, subject_sub, ended, ended_by, ended_at, created_at, seen_at, hidden_at FROM notifications ORDER BY id`,
	} {
		rows, err := s.db.Query(q)
		if err != nil {
			t.Fatal(err)
		}
		cols, _ := rows.Columns()
		for rows.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				t.Fatal(err)
			}
			out += fmt.Sprint(vals) + ";"
		}
		_ = rows.Close()
	}
	return out
}

func TestUnknownSubIsNotFound(t *testing.T) {
	s, _, _ := newStore(t)
	if _, err := s.Approve(ctx, "nobody", "admin"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("approve: %v", err)
	}
	if _, err := s.Reject(ctx, "nobody", "admin"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("reject: %v", err)
	}
	if err := s.Withdraw(ctx, "nobody"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("withdraw: %v", err)
	}
}

func TestWithdraw_deletesTheRequestAndAdminsSeeItCancelled(t *testing.T) {
	s, _, _ := newStore(t)
	ok2(s.Submit(ctx, "applicant", []string{"admin"}))
	if err := s.Withdraw(ctx, "applicant"); err != nil {
		t.Fatal(err)
	}
	if _, ok := ok2(s.Get(ctx, "applicant")); ok {
		t.Fatal("a withdrawn request is still stored")
	}
	ns, unread := notes(t, s, "admin")
	if len(ns) != 1 || ns[0].Status != StatusWithdrawn || unread != 0 {
		t.Fatalf("admin notifications = %+v (unread %d), want one withdrawn and none unread", ns, unread)
	}
}

func TestRejectedSubCannotSubmitAgain(t *testing.T) {
	s, _, _ := newStore(t)
	ok2(s.Submit(ctx, "applicant", []string{"admin"}))
	ok1(s.Reject(ctx, "applicant", "admin"))
	before := dump(t, s)
	if _, _, err := s.Submit(ctx, "applicant", []string{"admin"}); !errors.Is(err, ErrRejected) {
		t.Fatalf("submit after rejection: err = %v, want ErrRejected", err)
	}
	if dump(t, s) != before {
		t.Fatal("a refused submit wrote")
	}
}

func TestApprovedSubSubmittingAgainStartsANewRequest(t *testing.T) {
	// A member removed later may ask again (spec S4); every admin's notification
	// of the first request must keep reading as the decision it announced.
	s, c, _ := newStore(t)
	old, _ := ok2(s.Submit(ctx, "applicant", []string{"admin-a", "admin-b"}))
	c.add(time.Hour)
	at := c.now()
	ok1(s.Approve(ctx, "applicant", "admin-a"))
	c.add(time.Hour)
	again, created := ok2(s.Submit(ctx, "applicant", []string{"admin-a", "admin-b"}))
	if !created || again.ID == old.ID || again.State != Pending {
		t.Fatalf("resubmit after approval = %+v (created %v)", again, created)
	}
	for _, who := range []string{"admin-a", "admin-b"} {
		ns, unread := notes(t, s, who)
		if len(ns) != 2 || unread != 1 || ns[0].Status != StatusPending {
			t.Fatalf("%s: %+v (unread %d), want the new pending one first and one unread", who, ns, unread)
		}
		if first := ns[1]; first.Status != StatusDecided || first.Action != Approved || first.DecidedBy != "admin-a" || !first.DecidedAt.Equal(at) {
			t.Fatalf("%s: the first request's notification lost its decision: %+v", who, first)
		}
	}
}

func TestNotifications_eachNamedAdminGetsOneAndNobodyElse(t *testing.T) {
	s, _, _ := newStore(t)
	ok2(s.Submit(ctx, "applicant", []string{"admin-a", "admin-b", "admin-a"}))
	for _, who := range []string{"admin-a", "admin-b"} {
		ns, unread := notes(t, s, who)
		if len(ns) != 1 || ns[0].Kind != SignupReceived || ns[0].Subject != "applicant" || ns[0].Status != StatusPending || unread != 1 {
			t.Fatalf("%s: %+v (unread %d)", who, ns, unread)
		}
	}
	for _, who := range []string{"member", "applicant"} {
		if ns, _ := notes(t, s, who); len(ns) != 0 {
			t.Fatalf("%s got %+v", who, ns)
		}
	}
}

func TestNotifications_statusOfTheRequestTheyAnnounce(t *testing.T) {
	s, c, _ := newStore(t)
	ok2(s.Submit(ctx, "decided", []string{"admin-a", "admin-b"}))
	ok2(s.Submit(ctx, "withdrawn", []string{"admin-a", "admin-b"}))
	ok2(s.Submit(ctx, "expired", []string{"admin-a", "admin-b"}))
	c.add(time.Hour)
	at := c.now()
	ok1(s.Approve(ctx, "decided", "admin-a"))
	if err := s.Withdraw(ctx, "withdrawn"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE signup_requests SET requested_at = ? WHERE sub = 'expired'`, c.now().Add(-PendingTTL-time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	ns, unread := notes(t, s, "admin-b")
	got := map[string]Notification{}
	for _, n := range ns {
		got[n.Subject] = n
	}
	if d := got["decided"]; d.Status != StatusDecided || d.Action != Approved || d.DecidedBy != "admin-a" || !d.DecidedAt.Equal(at) {
		t.Fatalf("decided: %+v", d)
	}
	if got["withdrawn"].Status != StatusWithdrawn {
		t.Fatalf("withdrawn: %+v", got["withdrawn"])
	}
	if got["expired"].Status != StatusGone {
		t.Fatalf("expired: %+v", got["expired"])
	}
	if len(ns) != 3 || unread != 0 {
		t.Fatalf("admin-b: %d notifications, unread %d; want 3 and 0", len(ns), unread)
	}
}

func TestHideAndSeen_onlyTheRecipientsOwnRows(t *testing.T) {
	s, _, path := newStore(t)
	ok2(s.Submit(ctx, "applicant", []string{"admin-a", "admin-b"}))
	nsA, _ := notes(t, s, "admin-a")
	nsB, _ := notes(t, s, "admin-b")
	before := dump(t, s)
	if err := s.Hide(ctx, "admin-a", nsB[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("hiding another's notification: %v", err)
	}
	if err := s.MarkSeen(ctx, "admin-a", nsB[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("marking another's notification seen: %v", err)
	}
	if err := s.Hide(ctx, "admin-a", 999999); !errors.Is(err, ErrNotFound) {
		t.Fatalf("hiding a missing notification: %v", err)
	}
	if dump(t, s) != before {
		t.Fatal("a refused hide or seen wrote")
	}

	if err := s.Hide(ctx, "admin-a", nsA[0].ID); err != nil {
		t.Fatal(err)
	}
	if ns, unread := notes(t, s, "admin-a"); len(ns) != 0 || unread != 0 {
		t.Fatalf("admin-a after hiding: %+v (unread %d)", ns, unread)
	}
	if ns, unread := notes(t, s, "admin-b"); len(ns) != 1 || unread != 1 {
		t.Fatalf("admin-b after admin-a hid: %+v (unread %d)", ns, unread)
	}
	if r, _ := ok2(s.Get(ctx, "applicant")); r.State != Pending {
		t.Fatalf("hiding changed the request: %+v", r)
	}
	if err := s.MarkSeen(ctx, "admin-b", nsB[0].ID); err != nil {
		t.Fatal(err)
	}

	// Both survive reopening the file.
	reopened := ok1(Open(ctx, openDB(t, path), s.now))
	if ns, _ := notes(t, reopened, "admin-a"); len(ns) != 0 {
		t.Fatalf("admin-a's hide did not survive reopening: %+v", ns)
	}
	ns, unread := notes(t, reopened, "admin-b")
	if len(ns) != 1 || !ns[0].Seen || unread != 0 {
		t.Fatalf("admin-b's seen did not survive reopening: %+v (unread %d)", ns, unread)
	}
}

func TestUnread_countsOpenRequestsAndResults(t *testing.T) {
	s, _, _ := newStore(t)
	ok2(s.Submit(ctx, "a1", []string{"admin"}))
	ok2(s.Submit(ctx, "a2", []string{"admin"}))
	ok2(s.Submit(ctx, "a3", []string{"admin"}))
	if _, unread := notes(t, s, "admin"); unread != 3 {
		t.Fatalf("unread = %d, want 3", unread)
	}
	ok1(s.Reject(ctx, "a1", "admin"))
	ns, unread := notes(t, s, "admin")
	if unread != 2 {
		t.Fatalf("after one decision unread = %d, want 2", unread)
	}
	if _, u := notes(t, s, "a1"); u != 1 {
		t.Fatalf("applicant's result unread = %d, want 1", u)
	}
	if err := s.MarkSeen(ctx, "admin", ns[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, unread := notes(t, s, "admin"); unread != 0 {
		t.Fatalf("after seen unread = %d, want 0", unread)
	}
	ok2(s.Submit(ctx, "a4", []string{"admin"}))
	if _, unread := notes(t, s, "admin"); unread != 1 {
		t.Fatalf("a notification newer than the seen mark: unread = %d, want 1", unread)
	}
}

func TestSweep_expiresPendingAfterThirtyDaysOnly(t *testing.T) {
	s, c, _ := newStore(t)
	ok2(s.Submit(ctx, "old", []string{"admin"}))
	ok2(s.Submit(ctx, "decided", []string{"admin"}))
	ok1(s.Reject(ctx, "decided", "admin"))
	if _, err := s.db.Exec(`CREATE TABLE oidc_sessions (id_hash TEXT); INSERT INTO oidc_sessions VALUES ('x');
		CREATE TABLE user_profiles (user_sub TEXT); INSERT INTO user_profiles VALUES ('old');`); err != nil {
		t.Fatal(err)
	}
	c.add(29 * 24 * time.Hour)
	ok2(s.Submit(ctx, "young", []string{"admin"}))
	if _, err := s.Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	if _, ok := ok2(s.Get(ctx, "old")); !ok {
		t.Fatal("a 29-day-old pending request was swept")
	}
	c.add(24 * time.Hour)
	expired, err := s.Sweep(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(expired, []string{"old"}) {
		t.Fatalf("Sweep reported %q as expired, want [old]", expired)
	}
	if _, ok := ok2(s.Get(ctx, "old")); ok {
		t.Fatal("a 30-day-old pending request survived the sweep")
	}
	for _, sub := range []string{"decided", "young"} {
		if _, ok := ok2(s.Get(ctx, sub)); !ok {
			t.Fatalf("the sweep deleted %s", sub)
		}
	}
	if count(t, s, `SELECT count(*) FROM oidc_sessions`) != 1 || count(t, s, `SELECT count(*) FROM user_profiles`) != 1 {
		t.Fatal("the sweep touched sessions or profiles")
	}
	if ns, _ := notes(t, s, "admin"); len(ns) != 3 || ns[2].Subject != "old" || ns[2].Status != StatusGone {
		t.Fatalf("admin notifications after expiry: %+v", ns)
	}
	if ns, _ := notes(t, s, "decided"); len(ns) != 1 {
		t.Fatalf("the applicant's result notification was swept: %+v", ns)
	}
}

func TestSweep_keepsNinetyDaysAndTwoHundredPerRecipient(t *testing.T) {
	s, c, _ := newStore(t)
	ok2(s.Submit(ctx, "hidden-old", []string{"admin"}))
	ns, _ := notes(t, s, "admin")
	if err := s.Hide(ctx, "admin", ns[0].ID); err != nil {
		t.Fatal(err)
	}
	ok1(s.Approve(ctx, "hidden-old", "admin"))
	c.add(89 * 24 * time.Hour)
	ok2(s.Submit(ctx, "kept", []string{"admin", "other"}))
	c.add(24 * time.Hour)
	for i := range MaxNotificationsPerUser {
		sub := fmt.Sprintf("bulk%03d", i)
		ok2(s.Submit(ctx, sub, []string{"admin"}))
		ok1(s.Approve(ctx, sub, "admin")) // keeps the pending set under its limit
	}
	if _, err := s.Sweep(ctx); err != nil {
		t.Fatal(err)
	}
	if n := count(t, s, `SELECT count(*) FROM notifications WHERE subject_sub = 'hidden-old'`); n != 0 {
		t.Fatalf("90-day-old notifications (hidden included) left: %d", n)
	}
	if n := count(t, s, `SELECT count(*) FROM notifications WHERE recipient_sub = 'admin'`); n != MaxNotificationsPerUser {
		t.Fatalf("admin keeps %d notifications, want %d", n, MaxNotificationsPerUser)
	}
	if n := count(t, s, `SELECT count(*) FROM notifications WHERE recipient_sub = 'admin' AND subject_sub = 'kept'`); n != 0 {
		t.Fatal("the cap kept the oldest notification instead of the newest")
	}
	if ns, _ := notes(t, s, "other"); len(ns) != 1 {
		t.Fatalf("another recipient's notification was capped: %+v", ns)
	}
	if r, ok := ok2(s.Get(ctx, "hidden-old")); !ok || r.State != Approved {
		t.Fatalf("deleting notifications changed the request: %+v %v", r, ok)
	}
	if r, ok := ok2(s.Get(ctx, "kept")); !ok || r.State != Pending {
		t.Fatalf("capping notifications changed the request: %+v %v", r, ok)
	}
}

func TestTablesHoldNoProfileColumns(t *testing.T) {
	s, _, _ := newStore(t)
	allowed := []string{"id", "sub", "state", "requested_at", "decided_at", "decided_by",
		"recipient_sub", "kind", "request_id", "subject_sub", "ended", "ended_by", "ended_at", "created_at", "seen_at", "hidden_at"}
	for _, table := range []string{"signup_requests", "notifications"} {
		rows, err := s.db.Query(`SELECT name FROM pragma_table_info(?)`, table)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for rows.Next() {
			var col string
			if err := rows.Scan(&col); err != nil {
				t.Fatal(err)
			}
			n++
			if !slices.Contains(allowed, col) {
				t.Errorf("%s has column %q, which is not one of the plain sub/state/time columns", table, col)
			}
		}
		_ = rows.Close()
		if n == 0 {
			t.Fatalf("%s has no columns", table)
		}
	}
}

func TestSeen_doesNotTouchAnotherRecipient(t *testing.T) {
	s, _, _ := newStore(t)
	// admin-b's notification gets the smaller id, so admin-a's mark covers it by number.
	ok2(s.Submit(ctx, "applicant", []string{"admin-b", "admin-a"}))
	nsA, _ := notes(t, s, "admin-a")
	if err := s.MarkSeen(ctx, "admin-a", nsA[0].ID); err != nil {
		t.Fatal(err)
	}
	ns, unread := notes(t, s, "admin-b")
	if len(ns) != 1 || ns[0].Seen || unread != 1 {
		t.Fatalf("admin-b after admin-a read: %+v (unread %d)", ns, unread)
	}
}

// S4 / spec §4.2: a lifted rejection leaves no request, keeps the admins'
// record of the decision, and lets the sub ask again.
func TestLift_onlyARejectionAndThenTheSubMayAskAgain(t *testing.T) {
	s, _, _ := newStore(t)
	if err := s.Lift(ctx, "nobody"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("lifting nothing: err = %v, want ErrNotFound", err)
	}
	ok2(s.Submit(ctx, "applicant", []string{"admin"}))
	if err := s.Lift(ctx, "applicant"); !errors.Is(err, ErrNotRejected) {
		t.Fatalf("lifting a pending request: err = %v, want ErrNotRejected", err)
	}
	ok1(s.Reject(ctx, "applicant", "admin"))
	if err := s.Lift(ctx, "applicant"); err != nil {
		t.Fatal(err)
	}
	if _, ok := ok2(s.Get(ctx, "applicant")); ok {
		t.Fatal("the lifted request is still there")
	}
	ns, _ := notes(t, s, "admin")
	if len(ns) != 1 || ns[0].Status != StatusDecided || ns[0].Action != Rejected || ns[0].DecidedBy != "admin" {
		t.Fatalf("admin notification after the lift: %+v", ns)
	}
	if r, created := ok2(s.Submit(ctx, "applicant", []string{"admin"})); !created || r.State != Pending {
		t.Fatalf("submit after lift = %+v %t", r, created)
	}
}

func TestKey_namesOneRequest(t *testing.T) {
	r := Request{ID: 7, RequestedAt: time.Unix(1_800_000_000, 0)}
	if got := r.Key(); got != "signup:7:1800000000" {
		t.Fatalf("Key = %q", got)
	}
}
