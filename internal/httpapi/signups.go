package httpapi

import (
	"errors"
	"net/http"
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
	out := SignupsResponse{Signups: []SignupEntry{}}
	for _, q := range all {
		if q.State == signup.Pending {
			out.Signups = append(out.Signups, toSignupEntry(q))
		}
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

// handleApproveSignup writes user.db before auth.db; arch §7.12 (A-23) gives
// the reason: a failure between the two leaves a member whose request still
// reads pending, which the same approve completes.
func (s *Server) handleApproveSignup(w http.ResponseWriter, r *http.Request) error {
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
	case q.State != signup.Pending:
		return signupError(signup.ErrAlreadyDecided)
	}
	if !s.oidc.BootstrapMember(sub) {
		if err := s.members.AddSignupMember(r.Context(), me, sub); err != nil && !errors.Is(err, userdata.ErrMemberExists) {
			return internalErr(err)
		}
	}
	q, err = st.Approve(r.Context(), sub, me)
	if err != nil {
		return signupError(err)
	}
	s.log.Info("signup approved", "actor", me, "target", sub)
	writeJSON(w, http.StatusOK, toSignupEntry(q))
	return nil
}

func (s *Server) handleRejectSignup(w http.ResponseWriter, r *http.Request) error {
	me, err := caller(r)
	if err != nil {
		return err
	}
	sub, err := signupSub(r)
	if err != nil {
		return err
	}
	s.memberMu.Lock()
	defer s.memberMu.Unlock()
	q, err := s.oidc.Signups().Reject(r.Context(), sub, me)
	if err != nil {
		return signupError(err)
	}
	if err := s.members.RecordSignupRejection(r.Context(), me, sub); err != nil {
		s.log.Error("signup rejected but not written to the member audit", "actor", me, "target", sub, "err", err)
		return internalErr(err)
	}
	s.log.Info("signup rejected", "actor", me, "target", sub)
	writeJSON(w, http.StatusOK, toSignupEntry(q))
	return nil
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
