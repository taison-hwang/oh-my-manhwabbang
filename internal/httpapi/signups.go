package httpapi

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"

	"shelf/internal/auth/signup"
	"shelf/internal/principal"
	"shelf/internal/userdata"
)

// The bodies of amendment A-23 (ruling E-81). arch §7.12 is normative.

type SignupEntry struct {
	Sub         string `json:"sub"`
	State       string `json:"state"`
	RequestedAt int64  `json:"requested_at"`
	DecidedAt   int64  `json:"decided_at,omitempty"`
	DecidedBy   string `json:"decided_by,omitempty"`
	// A pending request's stored profile (A-24); absent what uni-auth did
	// not give.
	Email         string `json:"email,omitempty"`
	EmailVerified *bool  `json:"email_verified,omitempty"`
	Name          string `json:"name,omitempty"`
	AvatarURL     string `json:"avatar_url,omitempty"`
}

type SignupsResponse struct {
	Signups []SignupEntry `json:"signups"`
}

type NotificationEntry struct {
	ID            int64  `json:"id"`
	Kind          string `json:"kind"`
	Sub           string `json:"sub"`
	CreatedAt     int64  `json:"created_at"`
	Seen          bool   `json:"seen"`
	RequestStatus string `json:"request_status,omitempty"`
	Action        string `json:"action,omitempty"`
	DecidedBy     string `json:"decided_by,omitempty"`
	DecidedAt     int64  `json:"decided_at,omitempty"`
}

type NotificationsResponse struct {
	Notifications []NotificationEntry `json:"notifications"`
	Unread        int                 `json:"unread"`
}

type notificationsSeenBody struct {
	UpTo *int64 `json:"up_to"`
}

const decidedSignupsShown = 100

var requestStatusNames = map[signup.RequestStatus]string{
	signup.StatusPending:   "pending",
	signup.StatusDecided:   "decided",
	signup.StatusWithdrawn: "withdrawn",
	signup.StatusGone:      "gone",
}

// signupsOn wraps every A-23 route, outside the admin check, so a server
// without the feature answers the same 404 to everyone.
func (s *Server) signupsOn(fn handlerFunc) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		if s.oidc == nil || s.members == nil {
			return notFound("no such endpoint: %s", r.URL.Path)
		}
		if s.oidc.Signups() == nil {
			return notFound("signup requests are not enabled on this server").withDetail("reason", "signup_disabled")
		}
		return fn(w, r)
	}
}

func caller(r *http.Request) (string, error) {
	p, ok := principal.From(r.Context())
	if !ok {
		return "", unauthorized()
	}
	return p.Sub, nil
}

func signupSub(r *http.Request) (string, error) {
	sub := r.PathValue("sub")
	if !userdata.ValidMemberSub(sub) {
		return "", badParam("sub", "sub must be 1-%d characters of letters, digits and -_.:", userdata.MaxSubLen)
	}
	return sub, nil
}

func signupError(err error) error {
	switch {
	case errors.Is(err, signup.ErrNotFound):
		return notFound("no such signup request")
	case errors.Is(err, signup.ErrAlreadyDecided):
		return conflict("this signup request is already decided").withDetail("reason", "already_decided")
	default:
		return internalErr(err)
	}
}

func toSignupEntry(q signup.Request) SignupEntry {
	e := SignupEntry{Sub: q.Sub, State: string(q.State), RequestedAt: q.RequestedAt.Unix(), DecidedBy: q.DecidedBy}
	if !q.DecidedAt.IsZero() {
		e.DecidedAt = q.DecidedAt.Unix()
	}
	return e
}

func (s *Server) handleListSignups(w http.ResponseWriter, r *http.Request) error {
	all, err := s.oidc.Signups().List(r.Context())
	if err != nil {
		return internalErr(err)
	}
	profiles, err := s.oidc.Profiles(r.Context())
	if err != nil {
		s.log.Warn("reading the applicants' profiles; requests listed without them", "err", err)
	}
	out := SignupsResponse{Signups: []SignupEntry{}}
	for _, q := range all {
		if q.State != signup.Pending {
			continue
		}
		e := toSignupEntry(q)
		if pr, ok := profiles[q.Sub]; ok {
			e.Email, e.Name = pr.Email, pr.Name
			if pr.Email != "" {
				verified := pr.EmailVerified
				e.EmailVerified = &verified
			}
			if pr.HasAvatar {
				e.AvatarURL = s.base + "/api/signups/" + url.PathEscape(q.Sub) + "/avatar"
			}
		}
		out.Signups = append(out.Signups, e)
	}
	decided := 0
	for _, q := range all {
		if q.State != signup.Pending && decided < decidedSignupsShown {
			out.Signups = append(out.Signups, toSignupEntry(q))
			decided++
		}
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// decideSignup is approve and reject. auth.db and user.db are two files, so
// the decision is written to auth.db first and its user.db half second; arch
// §7.12 (A-23) gives the reason. Whether the half was written is read from
// the audit row that half writes in its own transaction, never guessed from
// who is a member now, and a request carrying the same decision without it
// gets it now exactly as auth.db recorded it: decider and time are the
// decision's, not the caller's.
func (s *Server) decideSignup(w http.ResponseWriter, r *http.Request, to signup.State) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	sub, err := signupSub(r)
	if err != nil {
		return err
	}
	st := s.oidc.Signups()
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	q, ok, err := st.Get(r.Context(), sub)
	switch {
	case err != nil:
		return internalErr(err)
	case !ok:
		return signupError(signup.ErrNotFound)
	case q.State == signup.Pending:
		decide := st.Approve
		if to == signup.Rejected {
			decide = st.Reject
		}
		if q, err = decide(r.Context(), sub, me); err != nil {
			return signupError(err)
		}
	case q.State != to:
		return signupError(signup.ErrAlreadyDecided)
	default:
		done, err := s.signupRecorded(r, q)
		if err != nil {
			return internalErr(err)
		}
		if done {
			return signupError(signup.ErrAlreadyDecided)
		}
	}
	if err := s.recordSignup(r, q); err != nil {
		s.log.Error("signup decided but not yet written to user.db; the same decision completes it",
			"decider", q.DecidedBy, "caller", me, "target", sub, "decision", string(to), "err", err)
		return internalErr(err)
	}
	if to == signup.Rejected {
		s.oidc.DropProfile(r.Context(), sub)
	}
	s.log.Info("signup decided", "decider", q.DecidedBy, "caller", me, "target", sub, "decision", string(to))
	writeJSON(w, http.StatusOK, toSignupEntry(q))
	return nil
}

func (s *Server) signupRecorded(r *http.Request, q signup.Request) (bool, error) {
	key := q.Key()
	if q.State == signup.Rejected {
		return s.members.HasAudit(r.Context(), "reject_signup", q.Sub, key)
	}
	for _, action := range []string{"add", "approve_signup"} {
		if done, err := s.members.HasAudit(r.Context(), action, q.Sub, key); err != nil || done {
			return done, err
		}
	}
	return false, nil
}

func (s *Server) recordSignup(r *http.Request, q signup.Request) error {
	if q.State == signup.Rejected {
		return s.members.RecordSignupRejection(r.Context(), q.DecidedBy, q.Sub, q.Key(), q.DecidedAt.Unix())
	}
	return s.members.RecordSignupApproval(r.Context(), q.DecidedBy, q.Sub, q.Key(), q.DecidedAt.Unix(),
		s.oidc.BootstrapMember(q.Sub))
}

func (s *Server) handleApproveSignup(w http.ResponseWriter, r *http.Request) error {
	return s.decideSignup(w, r, signup.Approved)
}

func (s *Server) handleRejectSignup(w http.ResponseWriter, r *http.Request) error {
	return s.decideSignup(w, r, signup.Rejected)
}

// handleClearSignupRejection is `DELETE /api/signups/{sub}` (A-24): user.db's
// audit row first, keyed so a retry after the auth.db delete failed writes no
// second one, then the delete.
func (s *Server) handleClearSignupRejection(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	sub, err := signupSub(r)
	if err != nil {
		return err
	}
	st := s.oidc.Signups()
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	q, ok, err := st.Get(r.Context(), sub)
	switch {
	case err != nil:
		return internalErr(err)
	case !ok:
		return signupError(signup.ErrNotFound)
	case q.State != signup.Rejected:
		return conflict("this signup request is not rejected").withDetail("reason", "not_rejected")
	}
	if err := s.members.RecordSignupClear(r.Context(), me, sub, q.Key()); err != nil {
		return internalErr(err)
	}
	if err := st.Lift(r.Context(), sub); err != nil && !errors.Is(err, signup.ErrNotFound) {
		s.log.Error("rejection clear audited but not yet deleted; clearing again completes it", "caller", me, "target", sub, "err", err)
		return internalErr(err)
	}
	s.log.Info("signup rejection cleared", "caller", me, "target", sub)
	noContent(w)
	return nil
}

// handleSignupAvatar is `GET /api/signups/{sub}/avatar` (A-24): a pending
// applicant's re-encoded picture.
func (s *Server) handleSignupAvatar(w http.ResponseWriter, r *http.Request) error {
	sub, err := signupSub(r)
	if err != nil {
		return err
	}
	q, ok, err := s.oidc.Signups().Get(r.Context(), sub)
	if err != nil {
		return internalErr(err)
	}
	if !ok || q.State != signup.Pending {
		return notFound("no avatar")
	}
	return s.serveAvatar(w, r, sub)
}

func (s *Server) handleListNotifications(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	ns, unread, err := s.oidc.Signups().Notifications(r.Context(), me)
	if err != nil {
		return internalErr(err)
	}
	out := NotificationsResponse{Notifications: make([]NotificationEntry, 0, len(ns)), Unread: unread}
	for _, n := range ns {
		e := NotificationEntry{ID: n.ID, Kind: string(n.Kind), Sub: n.Subject, CreatedAt: n.CreatedAt.Unix(), Seen: n.Seen,
			RequestStatus: requestStatusNames[n.Status]}
		if n.Status == signup.StatusDecided {
			e.Action, e.DecidedBy, e.DecidedAt = string(n.Action), n.DecidedBy, n.DecidedAt.Unix()
		}
		out.Notifications = append(out.Notifications, e)
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) handleNotificationsSeen(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	var body notificationsSeenBody
	if err := decodeJSON(w, r, maxJSONBody, &body); err != nil {
		return err
	}
	if body.UpTo == nil || *body.UpTo <= 0 {
		return badParam("up_to", "up_to must be the id of one of your notifications")
	}
	if err := s.oidc.Signups().MarkSeen(r.Context(), me, *body.UpTo); err != nil {
		return notificationError(err)
	}
	noContent(w)
	return nil
}

func (s *Server) handleHideNotification(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return badParam("id", "id must be the id of one of your notifications")
	}
	if err := s.oidc.Signups().Hide(r.Context(), me, id); err != nil {
		return notificationError(err)
	}
	noContent(w)
	return nil
}

func notificationError(err error) error {
	if errors.Is(err, signup.ErrNotFound) {
		return notFound("no such notification")
	}
	return internalErr(err)
}
