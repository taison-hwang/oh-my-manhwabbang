package userdata_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"shelf/internal/userdata"
)

func TestMembers_addListRemoveAndAudit(t *testing.T) {
	db, clk, _ := newDB(t)
	ctx := context.Background()

	if m, a, err := db.MemberRole(ctx, "bob"); err != nil || m || a {
		t.Fatalf("an unknown sub = member %v admin %v err %v, want neither", m, a, err)
	}
	if err := db.AddMember(ctx, "root", "bob", "동생"); err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Minute)
	if err := db.AddMember(ctx, "root", "bob", ""); !errors.Is(err, userdata.ErrMemberExists) {
		t.Fatalf("adding twice = %v, want ErrMemberExists", err)
	}
	if m, a, err := db.MemberRole(ctx, "bob"); err != nil || !m || a {
		t.Fatalf("bob = member %v admin %v err %v, want a plain member", m, a, err)
	}
	if err := db.SetMemberAdmin(ctx, "root", "bob", true); err != nil {
		t.Fatal(err)
	}
	if _, a, _ := db.MemberRole(ctx, "bob"); !a {
		t.Fatal("bob should be an admin after SetMemberAdmin")
	}
	if err := db.SetMemberAdmin(ctx, "root", "ghost", true); !errors.Is(err, userdata.ErrNotFound) {
		t.Fatalf("promoting a non-member = %v, want ErrNotFound", err)
	}
	list, err := db.ListMembers(ctx)
	if err != nil || len(list) != 1 || list[0].Sub != "bob" || list[0].Note != "동생" || !list[0].Admin || list[0].AddedBy != "root" {
		t.Fatalf("ListMembers = %+v, %v", list, err)
	}
	if err := db.RemoveMember(ctx, "root", "bob"); err != nil {
		t.Fatal(err)
	}
	if err := db.RemoveMember(ctx, "root", "bob"); !errors.Is(err, userdata.ErrNotFound) {
		t.Fatalf("removing twice = %v, want ErrNotFound", err)
	}

	audit, err := db.ListAudit(ctx, 100)
	if err != nil || len(audit) != 3 {
		t.Fatalf("audit = %+v, %v; want add, promote, remove", audit, err)
	}
	if audit[0].Action != "remove" || audit[2].Action != "add" || audit[0].Actor != "root" || audit[0].Target != "bob" {
		t.Fatalf("audit order/fields = %+v (newest first)", audit)
	}
}

// MC-9: the audit table cannot be rewritten, even by a bug.
func TestMembers_auditIsAppendOnly(t *testing.T) {
	db, _, dir := newDB(t)
	if err := db.AddMember(context.Background(), "root", "bob", ""); err != nil {
		t.Fatal(err)
	}
	raw := openRaw(t, dir+"/user.db")
	for _, stmt := range []string{`UPDATE member_audit SET actor_sub = 'x'`, `DELETE FROM member_audit`} {
		if _, err := raw.Exec(stmt); err == nil {
			t.Fatalf("%q succeeded; member_audit must be append-only", stmt)
		}
	}
}

// MC-14: values the table's own rules refuse never reach it.
func TestMembers_refusesBadInput(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	long := make([]byte, 129)
	for i := range long {
		long[i] = 'a'
	}
	for name, c := range map[string][2]string{
		"empty sub": {"", ""}, "space in sub": {"a b", ""}, "sub too long": {string(long), ""},
		"bad char": {"a/b", ""}, "note too long": {"ok", "가나다라마바사아자차카타파하가나다라마바사아자차카타파하가나다라마바사아자차카타파하"},
	} {
		if err := db.AddMember(ctx, "root", c[0], c[1]); !errors.Is(err, userdata.ErrInvalidArgument) {
			t.Errorf("%s: err = %v, want ErrInvalidArgument", name, err)
		}
	}
	if list, _ := db.ListMembers(ctx); len(list) != 0 {
		t.Fatalf("rejected input wrote rows: %+v", list)
	}
}

// MC-12: v4 → v5 keeps every authored row.
func TestOpen_upgradeFromV4_addsMembersAndKeepsData(t *testing.T) {
	dir := t.TempDir()
	clk := newClock()
	first := openIn(t, dir, clk)
	if _, err := first.PutProgress(asSub("alice"), update("b1", "s1", 5, 10)); err != nil {
		t.Fatal(err)
	}
	_ = first.Close()
	raw := openRaw(t, dir+"/user.db")
	for _, stmt := range []string{`DROP TABLE members`, `DROP TABLE member_audit`, `UPDATE meta SET value = '4' WHERE key = 'schema_version'`} {
		if _, err := raw.Exec(stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	_ = raw.Close()
	up := openIn(t, dir, clk)
	if v, err := up.SchemaVersion(context.Background()); err != nil || v != 5 {
		t.Fatalf("schema version = %d, %v; want 5", v, err)
	}
	if got, err := up.GetProgress(asSub("alice"), "b1"); err != nil || got.LastPage != 5 {
		t.Fatalf("alice's row after the upgrade = %+v, %v", got, err)
	}
	if err := up.AddMember(context.Background(), "root", "bob", ""); err != nil {
		t.Fatalf("writing the new table after the upgrade: %v", err)
	}
}

// MC-12: a schema '3' file climbs through '4' to '5' and every v3 row is the
// same afterwards.
func TestOpen_upgradeFromV3_reachesV5WithV3RowsUnchanged(t *testing.T) {
	dir := t.TempDir()
	clk := newClock()
	first := openIn(t, dir, clk)
	for _, u := range []userdata.ProgressUpdate{update("b1", "s1", 5, 10), update("b2", "s1", 7, 9)} {
		if _, err := first.PutProgress(context.Background(), u); err != nil {
			t.Fatal(err)
		}
	}
	_ = first.Close()

	v3Tables := []string{"progress", "book_prefs", "settings", "view_state", "series_seen", "book_covers", "series_prefs", "pending_relocations"}
	dump := func(raw *sql.DB) map[string][]string {
		out := map[string][]string{}
		for _, tbl := range v3Tables {
			rows, err := raw.Query(`SELECT * FROM ` + tbl)
			if err != nil {
				t.Fatalf("%s: %v", tbl, err)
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
				out[tbl] = append(out[tbl], fmt.Sprint(vals...))
			}
			_ = rows.Close()
		}
		return out
	}

	raw := openRaw(t, dir+"/user.db")
	before := dump(raw)
	if len(before["progress"]) != 2 {
		t.Fatalf("seeded %d progress rows, want 2", len(before["progress"]))
	}
	for _, stmt := range []string{
		`DROP TABLE IF EXISTS members`, `DROP TABLE IF EXISTS member_audit`,
		`DROP TABLE IF EXISTS user_progress`, `DROP TABLE IF EXISTS user_book_prefs`, `DROP TABLE IF EXISTS user_settings`,
		`DROP TABLE IF EXISTS user_view_state`, `DROP TABLE IF EXISTS users`,
		`UPDATE meta SET value = '3' WHERE key = 'schema_version'`,
	} {
		if _, err := raw.Exec(stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	_ = raw.Close()

	up := openIn(t, dir, clk)
	if v, err := up.SchemaVersion(context.Background()); err != nil || v != 5 {
		t.Fatalf("schema version = %d, %v; want 5", v, err)
	}
	_ = up.Close()
	raw = openRaw(t, dir+"/user.db")
	if after := dump(raw); !reflect.DeepEqual(before, after) {
		t.Fatalf("v3 rows changed by the upgrade:\nbefore %v\nafter  %v", before, after)
	}
	for _, tbl := range []string{"members", "member_audit", "users", "user_progress"} {
		if _, err := raw.Exec(`SELECT 1 FROM ` + tbl + ` LIMIT 1`); err != nil {
			t.Errorf("table %s missing after the upgrade: %v", tbl, err)
		}
	}
}

func TestMembers_signupApprovalAddsAPlainMemberAuditedWithTheRequestKey(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	if done, err := db.HasAudit(ctx, "add", "carol", "signup:7:100"); err != nil || done {
		t.Fatalf("HasAudit before = %v %v", done, err)
	}
	if err := db.RecordSignupApproval(ctx, "root", "carol", "signup:7:100", 555, false); err != nil {
		t.Fatal(err)
	}
	if m, a, err := db.MemberRole(ctx, "carol"); err != nil || !m || a {
		t.Fatalf("carol = member %v admin %v err %v, want a plain member", m, a, err)
	}
	rows, _ := db.ListMembers(ctx)
	if len(rows) != 1 || rows[0].Note != "" || rows[0].AddedBy != "root" || rows[0].AddedAt != 555 {
		t.Fatalf("members = %+v, want carol with no note, added by root at the decision time", rows)
	}
	if err := db.RecordSignupApproval(ctx, "root", "bad sub", "signup:8:100", 555, false); !errors.Is(err, userdata.ErrInvalidArgument) {
		t.Fatalf("a bad sub = %v, want ErrInvalidArgument", err)
	}
	got, _ := db.ListAudit(ctx, 10)
	if len(got) != 1 || got[0].Action != "add" || got[0].Actor != "root" || got[0].Target != "carol" || got[0].Detail != "signup:7:100" || got[0].At != 555 {
		t.Fatalf("audit = %+v, want one add of carol by root with the request key at the decision time", got)
	}
	for _, c := range []struct{ action, target, detail string }{
		{"add", "carol", "signup:7:100"}, {"reject_signup", "carol", "signup:7:100"},
		{"add", "dave", "signup:7:100"}, {"add", "carol", "signup:7:101"},
	} {
		want := c == struct{ action, target, detail string }{"add", "carol", "signup:7:100"}
		if done, err := db.HasAudit(ctx, c.action, c.target, c.detail); err != nil || done != want {
			t.Errorf("HasAudit(%+v) = %v %v, want %v", c, done, err, want)
		}
	}
}

// Approving someone who already is a member, in the table or in the
// configuration, changes no member row and records approve_signup instead.
func TestMembers_signupApprovalOfAMemberRecordsApproveSignup(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	if err := db.AddMember(ctx, "root", "erin", "가족"); err != nil {
		t.Fatal(err)
	}
	if err := db.RecordSignupApproval(ctx, "admin2", "erin", "signup:9:100", 555, false); err != nil {
		t.Fatal(err)
	}
	if err := db.RecordSignupApproval(ctx, "admin2", "frank", "signup:10:100", 555, true); err != nil {
		t.Fatal(err)
	}
	rows, _ := db.ListMembers(ctx)
	if len(rows) != 1 || rows[0].Sub != "erin" || rows[0].Note != "가족" || rows[0].AddedBy != "root" {
		t.Fatalf("members = %+v, want erin untouched and no frank", rows)
	}
	got, _ := db.ListAudit(ctx, 10)
	if len(got) != 3 || got[0].Action != "approve_signup" || got[0].Target != "frank" || got[0].Detail != "signup:10:100" ||
		got[1].Action != "approve_signup" || got[1].Target != "erin" || got[1].Actor != "admin2" || got[1].Detail != "signup:9:100" {
		t.Fatalf("audit = %+v, want the manual add then two approve_signup rows", got)
	}
}

func TestMembers_signupRejectionIsAuditedAndAddsNoMember(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	if err := db.RecordSignupRejection(ctx, "root", "dave", "signup:3:100", 777); err != nil {
		t.Fatal(err)
	}
	if m, _, _ := db.MemberRole(ctx, "dave"); m {
		t.Fatal("a rejection made dave a member")
	}
	got, _ := db.ListAudit(ctx, 10)
	if len(got) != 1 || got[0].Action != "reject_signup" || got[0].Actor != "root" || got[0].Target != "dave" || got[0].Detail != "signup:3:100" || got[0].At != 777 {
		t.Fatalf("audit = %+v, want one reject_signup of dave by root", got)
	}
	if err := db.RecordSignupRejection(ctx, "", "dave", "signup:3:100", 777); !errors.Is(err, userdata.ErrInvalidArgument) {
		t.Fatalf("no actor = %v, want ErrInvalidArgument", err)
	}
}

func TestMembers_tableAdminsAreTheAdminRows(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	for _, sub := range []string{"plain", "boss"} {
		if err := db.AddMember(ctx, "root", sub, ""); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.SetMemberAdmin(ctx, "root", "boss", true); err != nil {
		t.Fatal(err)
	}
	got, err := db.AdminSubs(ctx)
	if err != nil || !reflect.DeepEqual(got, []string{"boss"}) {
		t.Fatalf("AdminSubs = %q, %v; want [boss]", got, err)
	}
}

// Spec §4.2: an `add` of the sub after its rejection's audit row lifts the
// rejection; an add before it, or a rejection never written, does not.
func TestMembers_addedAfterRejection(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	const key = "signup:1:100"
	ask := func() bool {
		t.Helper()
		ok, err := db.AddedAfterRejection(ctx, "app", key)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if err := db.AddMember(ctx, "root", "app", ""); err != nil {
		t.Fatal(err)
	}
	if ask() {
		t.Fatal("an add with no rejection row lifted it")
	}
	if err := db.RemoveMember(ctx, "root", "app"); err != nil {
		t.Fatal(err)
	}
	if err := db.RecordSignupRejection(ctx, "root", "app", key, 100); err != nil {
		t.Fatal(err)
	}
	if ask() {
		t.Fatal("an add before the rejection lifted it")
	}
	if err := db.AddMember(ctx, "root", "other", ""); err != nil {
		t.Fatal(err)
	}
	if ask() {
		t.Fatal("another sub's add lifted it")
	}
	if err := db.AddMember(ctx, "root", "app", ""); err != nil {
		t.Fatal(err)
	}
	if !ask() {
		t.Fatal("an add after the rejection did not lift it")
	}
}

func TestMembers_clearingARejectionIsAuditedOnce(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	for range 2 {
		if err := db.RecordSignupClear(ctx, "root", "app", "signup:1:100"); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := db.ListAudit(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Action != "clear_signup_rejection" || rows[0].Target != "app" ||
		rows[0].Detail != "signup:1:100" || rows[0].Actor != "root" {
		t.Fatalf("audit = %+v, want one clear_signup_rejection", rows)
	}
	if err := db.RecordSignupClear(ctx, "", "app", "k"); !errors.Is(err, userdata.ErrInvalidArgument) {
		t.Fatalf("no actor = %v", err)
	}
}

// A direct add that ends a signup request writes the member, the add row with
// the note and the keyed approve_signup row in one transaction.
func TestMembers_addForSignupIsOneTransaction(t *testing.T) {
	db, _, _ := newDB(t)
	ctx := context.Background()
	if err := db.AddMemberForSignup(ctx, "root", "app", "가족", "signup:1:100", "boss", 100); err != nil {
		t.Fatal(err)
	}
	rows, err := db.ListAudit(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[1].Action != "add" || rows[1].Detail != "가족" || rows[1].Actor != "root" ||
		rows[0].Action != "approve_signup" || rows[0].Detail != "signup:1:100" || rows[0].Actor != "boss" || rows[0].At != 100 {
		t.Fatalf("audit = %+v", rows)
	}
	if err := db.AddMemberForSignup(ctx, "root", "app", "", "signup:1:100", "boss", 100); !errors.Is(err, userdata.ErrMemberExists) {
		t.Fatalf("second add = %v, want ErrMemberExists", err)
	}
	if rows, _ := db.ListAudit(ctx, 10); len(rows) != 2 {
		t.Fatalf("a refused add wrote: %+v", rows)
	}
}

func TestMembers_lastRemovals(t *testing.T) {
	db, clk, _ := newDB(t)
	ctx := t.Context()
	var want int64
	for range 2 {
		if err := db.AddMember(ctx, "root", "bob", ""); err != nil {
			t.Fatal(err)
		}
		clk.Advance(time.Minute)
		want = clk.Now().Unix()
		if err := db.RemoveMember(ctx, "root", "bob"); err != nil {
			t.Fatal(err)
		}
	}
	clk.Advance(time.Minute)
	for _, sub := range []string{"bob", "amy"} {
		if err := db.AddMember(ctx, "root", sub, ""); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := db.LastRemovals(ctx); err != nil || !reflect.DeepEqual(got, map[string]int64{"bob": want}) {
		t.Errorf("= %v, %v; want bob's second removal at %d only", got, err, want)
	}
}
