package oidc

import (
	"context"
	"errors"

	"shelf/internal/auth/signup"
)

// applicant answers the verified callback of a sub outside the allow list
// with signup requests on (ruling E-81, spec D1–D20, §4.2). A request is filed
// or withdrawn only here, after uni-auth said who came back.
func (s *Service) applicant(ctx context.Context, m *metadata, intent Intent, sub, accessToken string) (Outcome, error) {
	q, ok, err := s.signups.Get(ctx, sub)
	if err != nil {
		return 0, err
	}
	if ok && q.State == signup.Rejected {
		lifted, err := s.cfg.SignupMembers.AddedAfterRejection(ctx, sub, q.Key())
		if err != nil {
			return 0, err
		}
		if !lifted {
			return OutcomeSignupRejected, nil
		}
		if err := s.signups.Lift(ctx, sub); err != nil && !errors.Is(err, signup.ErrNotFound) {
			return 0, err
		}
		ok = false
	}
	if ok && q.State == signup.Pending {
		if intent != IntentWithdraw {
			s.refreshProfile(ctx, m, sub, accessToken)
			return OutcomeSignupWaiting, nil
		}
		if err := s.signups.Withdraw(ctx, sub); err != nil && !errors.Is(err, signup.ErrNotFound) {
			return 0, err
		}
		s.DropProfile(ctx, sub)
		return OutcomeSignupAsk, nil
	}
	if intent != IntentApply {
		return OutcomeSignupAsk, nil
	}
	admins, err := s.SignupAdmins(ctx)
	if err != nil {
		return 0, err
	}
	switch _, _, err := s.signups.Submit(ctx, sub, admins); {
	case errors.Is(err, signup.ErrFull):
		return OutcomeSignupFull, nil
	case errors.Is(err, signup.ErrRejected):
		return OutcomeSignupRejected, nil
	case err != nil:
		return 0, err
	}
	s.log.Info("signup requested", "sub", sub)
	s.refreshProfile(ctx, m, sub, accessToken)
	return OutcomeSignupWaiting, nil
}

// SignupAdmins is everyone told of a new request: the configured admins and
// the table's.
func (s *Service) SignupAdmins(ctx context.Context) ([]string, error) {
	table, err := s.cfg.SignupMembers.AdminSubs(ctx)
	if err != nil {
		return nil, err
	}
	return append(append([]string(nil), s.cfg.AdminSubs...), table...), nil
}

// DropProfile deletes sub's stored profile and avatar. A failure is logged:
// the daily sweep tries again.
func (s *Service) DropProfile(ctx context.Context, sub string) {
	if s.profiles == nil {
		return
	}
	if err := s.profiles.drop(ctx, sub); err != nil {
		s.log.Warn("deleting an applicant's profile; the daily sweep retries", "sub", sub, "reason", "auth.db or avatar delete failed")
	}
}
