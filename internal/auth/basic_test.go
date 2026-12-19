package auth

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const basicPassword = "옳은-password"

type basicFixture struct {
	*Authenticator
	compares atomic.Int32
	now      atomic.Int64 // unix seconds
	log      bytes.Buffer
}

func newBasicFixture(t *testing.T) *basicFixture {
	t.Helper()
	hash, err := bcrypt.GenerateFromPassword([]byte(basicPassword), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	f := &basicFixture{}
	f.now.Store(1_700_000_000)
	f.Authenticator, err = New(Options{
		PasswordHash: hash,
		SessionKey:   make([]byte, KeyLength),
		Now:          func() time.Time { return time.Unix(f.now.Load(), 0) },
		Sleep:        func(time.Duration) {},
		Logger:       slog.New(slog.NewTextHandler(&f.log, &slog.HandlerOptions{Level: slog.LevelDebug})),
	})
	if err != nil {
		t.Fatal(err)
	}
	f.compare = func(hash, password []byte) error {
		f.compares.Add(1)
		return bcrypt.CompareHashAndPassword(hash, password)
	}
	return f
}

func basicRequest(ip, password string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/opds/v1.2/catalog", nil)
	r.RemoteAddr = ip + ":40000"
	r.SetBasicAuth("reader", password)
	return r
}

func TestBasic_theSecondRequestDoesNotRunBcrypt(t *testing.T) {
	f := newBasicFixture(t)
	for i := range 20 {
		if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
			t.Fatalf("request %d: %v", i, err)
		}
	}
	// The credential is what was verified, not the address or the user name.
	other := basicRequest("10.0.0.2", basicPassword)
	other.SetBasicAuth("", basicPassword)
	if err := f.Basic(other); err != nil {
		t.Fatal(err)
	}
	if n := f.compares.Load(); n != 1 {
		t.Errorf("%d bcrypt comparisons for one password, want 1", n)
	}
}

func TestBasic_aWrongPasswordIsComparedEveryTimeAndNeverPasses(t *testing.T) {
	f := newBasicFixture(t)
	if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
		t.Fatal(err)
	}
	for i, wrong := range []string{basicPassword + "x", "", basicPassword + "x", "옳은-Password"} {
		if err := f.Basic(basicRequest("10.0.0.1", wrong)); !errors.Is(err, ErrBadCredentials) {
			t.Errorf("wrong password %d: %v, want ErrBadCredentials", i, err)
		}
	}
	if n := f.compares.Load(); n != 5 {
		t.Errorf("%d comparisons, want the good one and all four wrong ones", n)
	}
}

func TestBasic_whatIsRememberedIsAKeyedHashUnderAKeyOfThisProcess(t *testing.T) {
	a, b := newBasicFixture(t), newBasicFixture(t)
	for _, f := range []*basicFixture{a, b} {
		if f.verified.Load() != nil {
			t.Fatal("something is remembered before any request")
		}
		if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
			t.Fatal(err)
		}
	}
	if bytes.Equal(a.basicKey, b.basicKey) || bytes.Equal(a.basicKey, make([]byte, len(a.basicKey))) || len(a.basicKey) != 32 {
		t.Error("the key is not 32 random bytes made for each authenticator")
	}
	if *a.verified.Load() == *b.verified.Load() {
		t.Error("two processes remember the same value for one password")
	}
}

func TestBasic_noCredentialsCostNothing(t *testing.T) {
	f := newBasicFixture(t)
	for range 50 {
		r := httptest.NewRequest(http.MethodGet, "/opds/v1.2/catalog", nil)
		r.RemoteAddr = "10.0.0.1:1"
		if err := f.Basic(r); !errors.Is(err, ErrBadCredentials) {
			t.Fatalf("no credentials: %v", err)
		}
		r.Header.Set("Authorization", "Bearer abc")
		if err := f.Basic(r); !errors.Is(err, ErrBadCredentials) {
			t.Fatalf("another scheme: %v", err)
		}
	}
	if n := f.compares.Load(); n != 0 {
		t.Errorf("%d comparisons without a password", n)
	}
	if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
		t.Errorf("asking without credentials spent the attempts: %v", err)
	}
}

func TestBasic_theSixthFailureIsLimitedAndRecovers(t *testing.T) {
	f := newBasicFixture(t)
	if err := f.Basic(basicRequest("10.0.0.9", basicPassword)); err != nil {
		t.Fatal(err)
	}
	for i := range LoginBurst {
		if err := f.Basic(basicRequest("10.0.0.1", "wrong")); !errors.Is(err, ErrBadCredentials) {
			t.Fatalf("failure %d: %v", i+1, err)
		}
	}
	before := f.compares.Load()
	err := f.Basic(basicRequest("10.0.0.1", "wrong"))
	var rl *RateLimitError
	if !errors.As(err, &rl) || rl.RetryAfter != LoginRate {
		t.Fatalf("sixth failure: %v, want a RateLimitError of %v", err, LoginRate)
	}
	if f.compares.Load() != before {
		t.Error("a limited request still ran bcrypt")
	}

	// A verified reader at the same address, another address, and the web login
	// at the same address all go on.
	if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
		t.Errorf("the verified reader is blocked: %v", err)
	}
	if err := f.Basic(basicRequest("10.0.0.2", "wrong")); !errors.Is(err, ErrBadCredentials) {
		t.Errorf("another address: %v", err)
	}
	if _, _, err := f.Login(basicRequest("10.0.0.1", ""), []byte(basicPassword)); err != nil {
		t.Errorf("the web login is blocked: %v", err)
	}

	f.now.Add(int64(LoginRate / time.Second))
	if err := f.Basic(basicRequest("10.0.0.1", "wrong")); !errors.Is(err, ErrBadCredentials) {
		t.Errorf("after %v: %v, want one more attempt", LoginRate, err)
	}
	if err := f.Basic(basicRequest("10.0.0.1", "wrong")); !errors.Is(err, ErrRateLimited) {
		t.Errorf("after %v: %v, want only one more attempt", LoginRate, err)
	}
}

func TestBasic_webLoginFailuresDoNotBlockAReader(t *testing.T) {
	f := newBasicFixture(t)
	for range LoginBurst + 1 {
		_, _, _ = f.Login(basicRequest("10.0.0.1", ""), []byte("wrong"))
	}
	if _, _, err := f.Login(basicRequest("10.0.0.1", ""), []byte(basicPassword)); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("control: the web login is not limited: %v", err)
	}
	if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
		t.Errorf("a reader is blocked by web login failures: %v", err)
	}
}

func TestBasic_aSuccessIsNotCountedAsAFailure(t *testing.T) {
	f := newBasicFixture(t)
	if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
		t.Fatal(err)
	}
	for i := range LoginBurst {
		if err := f.Basic(basicRequest("10.0.0.1", "wrong")); !errors.Is(err, ErrBadCredentials) {
			t.Errorf("failure %d after a success: %v", i+1, err)
		}
	}
}

func TestBasic_concurrentRequestsCannotOutrunTheLimit(t *testing.T) {
	f := newBasicFixture(t)
	var bad, limited atomic.Int32
	var wg sync.WaitGroup
	for range 60 {
		wg.Go(func() {
			switch err := f.Basic(basicRequest("10.0.0.1", "wrong")); {
			case errors.Is(err, ErrBadCredentials):
				bad.Add(1)
			case errors.Is(err, ErrRateLimited):
				limited.Add(1)
			default:
				t.Errorf("wrong password: %v", err)
			}
		})
	}
	wg.Wait()
	if bad.Load() != LoginBurst || limited.Load() != 60-LoginBurst || f.compares.Load() != LoginBurst {
		t.Errorf("%d refused, %d limited, %d compared; want %d, %d, %d", bad.Load(), limited.Load(), f.compares.Load(),
			LoginBurst, 60-LoginBurst, LoginBurst)
	}
}

// A reader opening a page of covers sends many requests at once with a
// password nobody has verified yet.
func TestBasic_concurrentFirstRequestsOfAGoodPasswordAllPass(t *testing.T) {
	f := newBasicFixture(t)
	var wg sync.WaitGroup
	for range 60 {
		wg.Go(func() {
			if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil {
				t.Errorf("good password: %v", err)
			}
		})
	}
	wg.Wait()
	if n := f.compares.Load(); n != 1 {
		t.Errorf("%d comparisons, want 1", n)
	}
}

func TestBasic_aRunningComparisonHoldsUpNeitherAVerifiedReaderNorALeavingOne(t *testing.T) {
	f := newBasicFixture(t)
	if err := f.Basic(basicRequest("10.0.0.3", basicPassword)); err != nil {
		t.Fatal(err)
	}
	entered, release := make(chan struct{}), make(chan struct{})
	f.compare = func([]byte, []byte) error {
		close(entered)
		<-release
		return bcrypt.ErrMismatchedHashAndPassword
	}
	first := make(chan error, 1)
	go func() { first <- f.Basic(basicRequest("10.0.0.1", "wrong")) }()
	<-entered

	verified := make(chan error, 1)
	go func() { verified <- f.Basic(basicRequest("10.0.0.3", basicPassword)) }()
	select {
	case err := <-verified:
		if err != nil {
			t.Errorf("the verified reader: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Error("the verified reader waits for someone else's comparison")
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := f.Basic(basicRequest("10.0.0.2", "wrong").WithContext(ctx)); !errors.Is(err, context.Canceled) {
		t.Errorf("a cancelled request: %v, want context.Canceled", err)
	}
	close(release)
	if err := <-first; !errors.Is(err, ErrBadCredentials) {
		t.Error(err)
	}
}

func TestBasic_neverLogsTheCredential(t *testing.T) {
	f := newBasicFixture(t)
	r := basicRequest("10.0.0.1", "secret-guess")
	for range LoginBurst + 1 {
		_ = f.Basic(r)
	}
	_ = f.Basic(basicRequest("10.0.0.2", basicPassword))
	if f.log.Len() == 0 {
		t.Fatal("failures left no log line")
	}
	header := r.Header.Get("Authorization")[len("Basic "):]
	for _, secret := range []string{"secret-guess", basicPassword, header} {
		if bytes.Contains(f.log.Bytes(), []byte(secret)) {
			t.Errorf("the log contains %q:\n%s", secret, f.log.String())
		}
	}
}

func TestBasic_aFailureIsPaddedLikeALogin(t *testing.T) {
	f := newBasicFixture(t)
	var slept time.Duration
	f.sleep = func(d time.Duration) { slept += d }
	if err := f.Basic(basicRequest("10.0.0.1", basicPassword)); err != nil || slept != 0 {
		t.Errorf("a good password: %v, padded by %v", err, slept)
	}
	_ = f.Basic(basicRequest("10.0.0.1", "wrong"))
	if slept != MinFailureDelay {
		t.Errorf("a wrong password was padded by %v, want %v", slept, MinFailureDelay)
	}
}

func TestBasic_disabledAuthenticatorAcceptsNothing(t *testing.T) {
	a, err := New(Options{})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.Basic(basicRequest("10.0.0.1", "")); !errors.Is(err, ErrDisabled) {
		t.Errorf("= %v, want ErrDisabled", err)
	}
}
