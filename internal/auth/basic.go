package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"net/http"
)

// Basic checks the HTTP Basic credentials of an OPDS reader against the login
// password (ruling E-76 §2.6). The user name is ignored: there is one password
// and no accounts.
//
// nil means the password is right. Otherwise it is ErrBadCredentials (also when
// there are no credentials at all), a [RateLimitError], or the context's error
// when the client left while waiting.
//
// A reader sends the password with every page, and bcrypt costs hundreds of
// milliseconds, so a verified password is remembered as an HMAC under a key
// that lives and dies with this process. Failures have their own buckets: a
// reader retrying an old password must not lock its owner out of the web login.
func (a *Authenticator) Basic(r *http.Request) error {
	if !a.Enabled() {
		return ErrDisabled
	}
	_, password, ok := r.BasicAuth()
	if !ok {
		return ErrBadCredentials
	}
	mac := a.basicMAC(password)
	if a.isVerified(mac) {
		return nil
	}

	// One comparison at a time. Requests sent together with a good password then
	// find it verified instead of spending the bucket, and no burst of bad ones
	// gets past it.
	select {
	case a.basicTurn <- struct{}{}:
	case <-r.Context().Done():
		return r.Context().Err()
	}
	start := a.now()
	err := a.compareBasic(ClientIP(r, a.trusted), password, mac)
	<-a.basicTurn
	if err == ErrBadCredentials {
		a.padFailure(start)
	}
	return err
}

func (a *Authenticator) compareBasic(client, password string, mac [sha256.Size]byte) error {
	if a.isVerified(mac) {
		return nil
	}
	if wait, ok := a.basicLimiter.allow(client); !ok {
		a.log.Warn("opds credentials rate limited", "remote", client, "retry_after_ms", wait.Milliseconds())
		return &RateLimitError{RetryAfter: wait}
	}
	if a.compare(a.hash, []byte(password)) != nil {
		a.log.Warn("opds credentials refused", "remote", client)
		return ErrBadCredentials
	}
	a.basicLimiter.refund(client)
	a.verified.Store(&mac)
	return nil
}

func (a *Authenticator) basicMAC(password string) (mac [sha256.Size]byte) {
	h := hmac.New(sha256.New, a.basicKey)
	_, _ = h.Write([]byte(password))
	h.Sum(mac[:0])
	return mac
}

func (a *Authenticator) isVerified(mac [sha256.Size]byte) bool {
	v := a.verified.Load()
	return v != nil && hmac.Equal(v[:], mac[:])
}
