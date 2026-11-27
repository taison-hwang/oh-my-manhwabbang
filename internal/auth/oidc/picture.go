package oidc

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/disintegration/imaging"
	"golang.org/x/image/webp"
)

// The picture limits of ruling E-80 §2.6.
const (
	pictureMaxURL       = 2048
	pictureMaxRedirects = 3
	pictureTimeout      = 10 * time.Second
	pictureMaxBody      = 1 << 20
	pictureMaxHeader    = 64 << 10
	pictureMaxSide      = 4096
	pictureMaxPixels    = 2048 * 2048
	avatarSide          = 256
	avatarQuality       = 85
)

// pictureError is a refusal reason. Its text is all that reaches the log, so
// it never carries the URL, the host or an address (E-80 §2.8).
type pictureError string

func (e pictureError) Error() string { return string(e) }

const (
	errPicHost      pictureError = "host not allowed"
	errPicURL       pictureError = "not an https URL on port 443"
	errPicRedirects pictureError = "too many redirects"
	errPicAddress   pictureError = "address refused"
	errPicConnect   pictureError = "connection failed"
	errPicStatus    pictureError = "not a 200 answer"
	errPicTooLarge  pictureError = "body over the size limit"
	errPicFormat    pictureError = "not a jpeg, png or webp image"
	errPicPixels    pictureError = "image over the pixel limit"
	errPicDecode    pictureError = "image does not decode"
)

// pictureFetcher downloads a profile picture under the rules of E-80 §2.6.
type pictureFetcher struct {
	hosts []string
	// relaxedOrigin is the issuer's origin when the issuer is loopback http
	// (E-74 §2.19's exception, which only a test deployment can meet). A URL
	// on exactly that origin may be http on its port and reach loopback.
	relaxedOrigin string
	// dial replaces the TCP dial; nil is the guarded net.Dialer. Tests only.
	dial    func(ctx context.Context, address string) (net.Conn, error)
	roots   *x509.CertPool
	timeout time.Duration
}

// check parses raw and applies the URL rules; relaxed reports the loopback
// test origin.
func (f *pictureFetcher) check(raw string) (u *url.URL, relaxed bool, err error) {
	if len(raw) > pictureMaxURL {
		return nil, false, errPicURL
	}
	u, err = url.Parse(raw)
	if err != nil || u.Opaque != "" || u.User != nil || u.Host == "" {
		return nil, false, errPicURL
	}
	host := u.Hostname()
	for i := range len(host) {
		// Lower-casing a non-ASCII host can produce an allowed ASCII name
		// (U+212A KELVIN SIGN lower-cases to 'k').
		if host[i] >= 0x80 {
			return nil, false, errPicHost
		}
	}
	if !slices.Contains(f.hosts, strings.ToLower(host)) {
		return nil, false, errPicHost
	}
	if f.relaxedOrigin != "" && origin(u) == f.relaxedOrigin {
		return u, true, nil
	}
	if u.Scheme != "https" || (u.Port() != "" && u.Port() != "443") {
		return nil, false, errPicURL
	}
	return u, false, nil
}

// fetch returns the body of the picture at raw, following at most three
// redirects that pass the same rules.
func (f *pictureFetcher) fetch(ctx context.Context, raw string) ([]byte, error) {
	timeout := f.timeout
	if timeout == 0 {
		timeout = pictureTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	u, relaxed, err := f.check(raw)
	if err != nil {
		return nil, err
	}
	for redirects := 0; ; redirects++ {
		body, next, err := f.get(ctx, u, relaxed)
		if err != nil || next == "" {
			return body, err
		}
		if redirects == pictureMaxRedirects {
			return nil, errPicRedirects
		}
		ref, err := u.Parse(next)
		if err != nil {
			return nil, errPicURL
		}
		if u, relaxed, err = f.check(ref.String()); err != nil {
			return nil, err
		}
	}
}

// get sends one request with no cookie, credential or Referer. next is the
// Location of a redirect.
func (f *pictureFetcher) get(ctx context.Context, u *url.URL, relaxed bool) (body []byte, next string, err error) {
	conn, err := f.connect(ctx, u, relaxed)
	if err != nil {
		return nil, "", err
	}
	defer func() { _ = conn.Close() }()
	stop := context.AfterFunc(ctx, func() { _ = conn.SetDeadline(time.Unix(1, 0)) })
	defer stop()
	if dl, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(dl)
	}
	req := (&http.Request{Method: http.MethodGet, URL: u, Host: u.Host, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1,
		Header: http.Header{"Accept": {"image/jpeg, image/png, image/webp"}}, Close: true}).WithContext(ctx)
	if err := req.Write(conn); err != nil {
		return nil, "", errPicConnect
	}
	resp, err := http.ReadResponse(bufio.NewReader(io.LimitReader(conn, pictureMaxBody+1+pictureMaxHeader)), req)
	if err != nil {
		return nil, "", errPicConnect
	}
	defer func() { _ = resp.Body.Close() }()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		if loc := resp.Header.Get("Location"); loc != "" {
			return nil, loc, nil
		}
		return nil, "", errPicStatus
	default:
		return nil, "", errPicStatus
	}
	if resp.ContentLength > pictureMaxBody {
		return nil, "", errPicTooLarge
	}
	body, err = io.ReadAll(io.LimitReader(resp.Body, pictureMaxBody+1))
	if err != nil {
		return nil, "", errPicConnect
	}
	if len(body) > pictureMaxBody {
		return nil, "", errPicTooLarge
	}
	return body, "", nil
}

func (f *pictureFetcher) connect(ctx context.Context, u *url.URL, relaxed bool) (net.Conn, error) {
	port := u.Port()
	if port == "" {
		port = map[string]string{"https": "443", "http": "80"}[u.Scheme]
	}
	address := net.JoinHostPort(u.Hostname(), port)
	var conn net.Conn
	var err error
	if f.dial != nil {
		conn, err = f.dial(ctx, address)
	} else {
		d := &net.Dialer{}
		if !relaxed {
			d.Control = guardAddress
		}
		conn, err = d.DialContext(ctx, "tcp", address)
	}
	if err != nil {
		if errors.Is(err, errPicAddress) {
			return nil, errPicAddress
		}
		return nil, errPicConnect
	}
	if u.Scheme != "https" {
		return conn, nil
	}
	tc := tls.Client(conn, &tls.Config{ServerName: u.Hostname(), RootCAs: f.roots, MinVersion: tls.VersionTLS12})
	if err := tc.HandshakeContext(ctx); err != nil {
		_ = conn.Close()
		return nil, errPicConnect
	}
	return tc, nil
}

// guardAddress runs after name resolution, on the address about to be
// connected, so a host whose DNS answer changes between check and connect
// still cannot reach this machine or its network.
func guardAddress(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return errPicAddress
	}
	if ip := net.ParseIP(host); ip == nil || blockedIP(ip) {
		return errPicAddress
	}
	return nil
}

// blockedPrefixes is the one list of addresses a picture download never
// connects to (ruling E-80 §2.6 points here). It covers every entry of the
// IANA IPv4 and IPv6 Special-Purpose Address Registries, whether or not the
// registry marks it globally reachable — TestPicture_registryIsRefused checks
// that against the registries' own CSV files in testdata/ — plus multicast,
// the deprecated IPv6 site-local range and the IPv4-compatible and
// IPv4-translated forms. An IPv4-mapped address (::ffff:0:0/96) is judged by
// the IPv4 address it carries.
var blockedPrefixes = func() []netip.Prefix {
	var out []netip.Prefix
	for _, c := range []string{
		// IPv4 registry
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
		"192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24",
		"192.168.0.0/16", "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
		"240.0.0.0/4", "255.255.255.255/32",
		// IPv4 multicast
		"224.0.0.0/4",
		// IPv6 registry (::/128 and ::1/128 sit inside ::/96)
		"::/96", "::ffff:0:0:0/96", "64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "100:0:0:1::/64", "2001::/23",
		"2001:db8::/32", "2002::/16", "2620:4f:8000::/48", "3fff::/20", "5f00::/16", "fc00::/7", "fe80::/10",
		// IPv6 site-local (deprecated) and multicast
		"fec0::/10", "ff00::/8",
	} {
		out = append(out, netip.MustParsePrefix(c))
	}
	return out
}()

func blockedIP(ip net.IP) bool {
	a, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	a = a.Unmap()
	for _, p := range blockedPrefixes {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// reencodeAvatar checks the format and size before decoding, then returns a
// fresh JPEG at most avatarSide on a side. The downloaded bytes themselves are
// never stored or served (E-80 §2.6).
func reencodeAvatar(b []byte) ([]byte, error) {
	var config func(io.Reader) (image.Config, error)
	var decode func(io.Reader) (image.Image, error)
	switch {
	case bytes.HasPrefix(b, []byte("\xff\xd8\xff")):
		config, decode = jpeg.DecodeConfig, jpeg.Decode
	case bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")):
		config, decode = png.DecodeConfig, png.Decode
	case len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		config, decode = webp.DecodeConfig, webp.Decode
	default:
		return nil, errPicFormat
	}
	cfg, err := config(bytes.NewReader(b))
	if err != nil {
		return nil, errPicDecode
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > pictureMaxSide || cfg.Height > pictureMaxSide ||
		cfg.Width*cfg.Height > pictureMaxPixels {
		return nil, errPicPixels
	}
	img, err := decode(bytes.NewReader(b))
	if err != nil {
		return nil, errPicDecode
	}
	w, h := img.Bounds().Dx(), img.Bounds().Dy()
	if w > avatarSide || h > avatarSide {
		if w >= h {
			img = imaging.Resize(img, avatarSide, 0, imaging.Lanczos)
		} else {
			img = imaging.Resize(img, 0, avatarSide, imaging.Lanczos)
		}
	}
	// A transparent PNG goes onto white rather than whatever its hidden
	// pixels hold.
	flat := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
	draw.Draw(flat, flat.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(flat, flat.Bounds(), img, img.Bounds().Min, draw.Over)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, flat, &jpeg.Options{Quality: avatarQuality}); err != nil {
		return nil, errPicDecode
	}
	return out.Bytes(), nil
}

// relaxedOriginFor is the issuer's origin when the issuer is http, which
// configuration admits only for a loopback host (E-74 §2.19), and "" otherwise.
func relaxedOriginFor(issuer string) string {
	u, err := url.Parse(issuer)
	if err != nil || u.Scheme != "http" {
		return ""
	}
	return origin(u)
}
