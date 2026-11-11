package userdata_test

import (
	"context"
	"errors"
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
