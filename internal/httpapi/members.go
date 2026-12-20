package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"shelf/internal/auth/signup"
	"shelf/internal/principal"
	"shelf/internal/userdata"
)

// MemberStore is the members table behind the admin API of ruling E-79.
// *userdata.DB implements it.
type MemberStore interface {
	ListMembers(ctx context.Context) ([]userdata.Member, error)
	ListAudit(ctx context.Context, limit int) ([]userdata.AuditEntry, error)
	MemberRole(ctx context.Context, sub string) (member, admin bool, err error)
	AddMember(ctx context.Context, actor, sub, note string) error
	RecordSignupApproval(ctx context.Context, decider, sub, key string, at int64, configMember bool) error
	RecordSignupRejection(ctx context.Context, decider, sub, key string, at int64) error
	HasAudit(ctx context.Context, action, target, detail string) (bool, error)
	RecordSignupClear(ctx context.Context, actor, sub, key string) error
	AddMemberForSignup(ctx context.Context, actor, sub, note, key, decider string, at int64) error
	RemoveMember(ctx context.Context, actor, sub string) error
	LastRemovals(ctx context.Context) (map[string]int64, error)
	SetMemberAdmin(ctx context.Context, actor, sub string, admin bool) error
}

const memberAuditLimit = 100

type memberDTO struct {
	Sub     string `json:"sub"`
	Note    string `json:"note"`
	Role    string `json:"role"`   // "admin" | "member"
	Source  string `json:"source"` // "config" | "app"
	AddedAt int64  `json:"added_at,omitempty"`
	AddedBy string `json:"added_by,omitempty"`
	// The display profile of ruling E-80. A member with no stored profile
	// has none of these, so a screen can tell "not known yet" apart.
	Email            string `json:"email,omitempty"`
	EmailVerified    *bool  `json:"email_verified,omitempty"`
	Name             string `json:"name,omitempty"`
	AvatarURL        string `json:"avatar_url,omitempty"`
	LoginProvider    string `json:"login_provider,omitempty"`
	ProfileUpdatedAt int64  `json:"profile_updated_at,omitempty"`
}

type auditDTO struct {
	At     int64  `json:"at"`
	Actor  string `json:"actor"`
	Action string `json:"action"`
	Target string `json:"target"`
	Detail string `json:"detail,omitempty"`
}

type membersDTO struct {
	Members        []memberDTO `json:"members"`
	Audit          []auditDTO  `json:"audit"`
	CanManageAdmin bool        `json:"can_manage_admins"`
	// Ruling E-80, MB-4: present (true) only while display profiles are
	// collected, so a member with no profile reads as "not known yet" rather
	// than "collection is off"; absent keeps the off server's body unchanged.
	ProfilesCollected bool `json:"profiles_collected,omitempty"`
}

// memberGate is 404 outside oidc mode (E-79 G8) and otherwise the caller's sub.
func (s *Server) memberGate(r *http.Request) (string, error) {
	if s.oidc == nil || s.members == nil {
		return "", notFound("no such endpoint: %s", r.URL.Path)
	}
	p, ok := principal.From(r.Context())
	if !ok {
		return "", unauthorized()
	}
	return p.Sub, nil
}

func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request) error {
	me, err := s.memberGate(r)
	if err != nil {
		return err
	}
	rows, err := s.members.ListMembers(r.Context())
	if err != nil {
		return internalErr(err)
	}
	entries, err := s.members.ListAudit(r.Context(), memberAuditLimit)
	if err != nil {
		return internalErr(err)
	}
	out := membersDTO{Members: []memberDTO{}, Audit: []auditDTO{}, CanManageAdmin: s.oidc.BootstrapAdmin(me)}
	seen := map[string]int{}
	for _, sub := range s.cfg.Auth.OIDC.AllowedSubs {
		seen[sub] = len(out.Members)
		out.Members = append(out.Members, memberDTO{Sub: sub, Role: "member", Source: "config"})
	}
	for _, sub := range s.cfg.Auth.OIDC.AdminSubs {
		if i, ok := seen[sub]; ok {
			out.Members[i].Role = "admin"
			continue
		}
		seen[sub] = len(out.Members)
		out.Members = append(out.Members, memberDTO{Sub: sub, Role: "admin", Source: "config"})
	}
	for _, m := range rows {
		if i, ok := seen[m.Sub]; ok {
			out.Members[i].Note = m.Note
			if m.Admin {
				out.Members[i].Role = "admin"
			}
			continue
		}
		role := "member"
		if m.Admin {
			role = "admin"
		}
		out.Members = append(out.Members, memberDTO{Sub: m.Sub, Note: m.Note, Role: role, Source: "app", AddedAt: m.AddedAt, AddedBy: m.AddedBy})
	}
	for _, e := range entries {
		out.Audit = append(out.Audit, auditDTO{At: e.At, Actor: e.Actor, Action: e.Action, Target: e.Target, Detail: e.Detail})
	}
	if s.oidc.ProfileEnabled() {
		out.ProfilesCollected = true
		profiles, err := s.oidc.Profiles(r.Context())
		if err != nil {
			s.log.Warn("reading the display profiles; members listed without them", "err", err)
		}
		for i := range out.Members {
			m := &out.Members[i]
			pr, ok := profiles[m.Sub]
			if !ok {
				continue
			}
			verified := pr.EmailVerified
			m.Email, m.EmailVerified, m.Name, m.LoginProvider = pr.Email, &verified, pr.Name, pr.LoginProvider
			m.ProfileUpdatedAt = pr.UpdatedAt.Unix()
			if pr.HasAvatar {
				m.AvatarURL = s.base + "/api/members/" + url.PathEscape(m.Sub) + "/avatar"
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) handleAddMember(w http.ResponseWriter, r *http.Request) error {
	me, err := s.memberGate(r)
	if err != nil {
		return err
	}
	var body struct {
		Sub  string `json:"sub"`
		Note string `json:"note"`
	}
	if err := decodeJSON(w, r, maxJSONBody, &body); err != nil {
		return err
	}
	body.Sub, body.Note = strings.TrimSpace(body.Sub), strings.TrimSpace(body.Note)
	if !userdata.ValidMemberSub(body.Sub) {
		return badParam("sub", "sub must be 1-%d characters of letters, digits and -_.:", userdata.MaxSubLen)
	}
	if utf8.RuneCountInString(body.Note) > userdata.MaxNoteLen {
		return badParam("note", "note must be at most %d characters", userdata.MaxNoteLen)
	}
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	if s.oidc.BootstrapMember(body.Sub) {
		return conflict("this user is already listed in the configuration").withDetail("reason", "already_member")
	}
	ended, err := s.endPendingSignup(r, me, body.Sub)
	if err != nil {
		return err
	}
	if ended != nil {
		err = s.members.AddMemberForSignup(r.Context(), me, body.Sub, body.Note, ended.Key(), ended.DecidedBy, ended.DecidedAt.Unix())
	} else {
		err = s.members.AddMember(r.Context(), me, body.Sub, body.Note)
	}
	switch {
	case errors.Is(err, userdata.ErrMemberExists):
		return conflict("this user is already a member").withDetail("reason", "already_member")
	case err != nil:
		return internalErr(err)
	}
	s.log.Info("member added", "actor", me, "target", body.Sub)
	writeJSON(w, http.StatusCreated, memberDTO{Sub: body.Sub, Note: body.Note, Role: "member", Source: "app"})
	return nil
}

// endPendingSignup approves sub's pending request, if any, before a direct
// add makes sub a member, so a later removal leads to a new request rather
// than back to the old one (spec §4.2). auth.db goes first; it returns the
// request whose user.db half the add must write, which is also an approved
// request an earlier, failed add left without that half.
func (s *Server) endPendingSignup(r *http.Request, me, sub string) (*signup.Request, error) {
	st := s.oidc.Signups()
	if st == nil {
		return nil, nil
	}
	if member, _, err := s.members.MemberRole(r.Context(), sub); err != nil || member {
		return nil, err
	}
	q, ok, err := st.Get(r.Context(), sub)
	if err != nil || !ok {
		return nil, err
	}
	switch q.State {
	case signup.Approved:
		done, err := s.signupRecorded(r, q)
		if err != nil || done {
			return nil, err
		}
		return &q, nil
	case signup.Pending:
		if q, err = st.Approve(r.Context(), sub, me); err != nil {
			return nil, internalErr(err)
		}
		return &q, nil
	}
	return nil, nil
}

func (s *Server) handleRemoveMember(w http.ResponseWriter, r *http.Request) error {
	me, err := s.memberGate(r)
	if err != nil {
		return err
	}
	target := r.PathValue("sub")
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	if err := s.guardMemberChange(r, me, target, true); err != nil {
		return err
	}
	// auth.db first: if the second step fails, a member without tokens is left
	// for the retry, never tokens that a later add would revive (E-76 §2.7).
	if err := s.oidc.DropAppTokens(r.Context(), target); err != nil {
		return internalErr(err)
	}
	switch err := s.members.RemoveMember(r.Context(), me, target); {
	case errors.Is(err, userdata.ErrNotFound):
		return notFound("no such member")
	case err != nil:
		return internalErr(err)
	}
	s.log.Info("member removed", "actor", me, "target", target)
	noContent(w)
	return nil
}

func (s *Server) handleSetMemberAdmin(w http.ResponseWriter, r *http.Request) error {
	me, err := s.memberGate(r)
	if err != nil {
		return err
	}
	var body struct {
		Admin *bool `json:"admin"`
	}
	if err := decodeJSON(w, r, maxJSONBody, &body); err != nil {
		return err
	}
	if body.Admin == nil {
		return badRequest("field %q is required", "admin").withDetail("field", "admin")
	}
	if !*body.Admin && r.PathValue("sub") == me {
		if s.oidc.BootstrapMember(me) {
			return conflict("this user is named in the configuration; change it there").withDetail("reason", "bootstrap_admin")
		}
		return conflict("you cannot remove or demote yourself").withDetail("reason", "self")
	}
	if !s.oidc.BootstrapAdmin(me) {
		return forbidden("admin_only", "only an administrator named in the configuration may grant or revoke administrators")
	}
	target := r.PathValue("sub")
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	if err := s.guardMemberChange(r, me, target, !*body.Admin); err != nil {
		return err
	}
	switch err := s.members.SetMemberAdmin(r.Context(), me, target, *body.Admin); {
	case errors.Is(err, userdata.ErrNotFound):
		return notFound("no such member")
	case err != nil:
		return internalErr(err)
	}
	s.log.Info("member admin mark changed", "actor", me, "target", target, "admin", *body.Admin)
	return s.writeMember(w, r, target)
}

// guardMemberChange refuses what E-79 §2.2 forbids. removing is true when the
// change takes the target's membership or admin right away.
func (s *Server) guardMemberChange(r *http.Request, me, target string, removing bool) error {
	if s.oidc.BootstrapMember(target) {
		return conflict("this user is named in the configuration; change it there").withDetail("reason", "bootstrap_admin")
	}
	member, _, err := s.members.MemberRole(r.Context(), target)
	if err != nil {
		return internalErr(err)
	}
	if !member {
		return notFound("no such member")
	}
	if !removing {
		return nil
	}
	// With the caller an administrator and not the target, another one always
	// remains, so "the last administrator" cannot arise (E-79 §2.2).
	if target == me {
		return conflict("you cannot remove or demote yourself").withDetail("reason", "self")
	}
	return nil
}

func (s *Server) writeMember(w http.ResponseWriter, r *http.Request, sub string) error {
	rows, err := s.members.ListMembers(r.Context())
	if err != nil {
		return internalErr(err)
	}
	for _, m := range rows {
		if m.Sub == sub {
			role := "member"
			if m.Admin {
				role = "admin"
			}
			writeJSON(w, http.StatusOK, memberDTO{Sub: m.Sub, Note: m.Note, Role: role, Source: "app", AddedAt: m.AddedAt, AddedBy: m.AddedBy})
			return nil
		}
	}
	return notFound("no such member")
}

// handleMemberAvatar is `GET /api/members/{sub}/avatar` (E-80): an admin's
// view of a member's stored avatar.
func (s *Server) handleMemberAvatar(w http.ResponseWriter, r *http.Request) error {
	if _, err := s.memberGate(r); err != nil {
		return err
	}
	return s.serveAvatar(w, r, r.PathValue("sub"))
}
