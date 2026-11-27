package oidc

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/binary"
	"encoding/csv"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
)

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.NRGBA{R: uint8(x), G: uint8(y), B: 200, A: 255})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// tlsPictureServer is an https server every dial is sent to, whatever the
// URL's host; example.com is in its certificate.
func tlsPictureServer(t *testing.T, h http.Handler) (*pictureFetcher, *atomic.Int32) {
	t.Helper()
	var hits atomic.Int32
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	roots := x509.NewCertPool()
	roots.AddCert(srv.Certificate())
	return &pictureFetcher{
		hosts: []string{"example.com"},
		roots: roots,
		dial: func(ctx context.Context, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "tcp", srv.Listener.Addr().String())
		},
	}, &hits
}

func TestPicture_urlRules(t *testing.T) {
	f := &pictureFetcher{hosts: []string{"lh3.googleusercontent.com", "k.kakaocdn.net"}}
	ok := []string{
		"https://lh3.googleusercontent.com/a/x=s96-c",
		"https://lh3.googleusercontent.com:443/a",
		"https://LH3.GoogleUserContent.com/a", // DNS names compare without case
	}
	for _, raw := range ok {
		if _, _, err := f.check(raw); err != nil {
			t.Errorf("%s refused: %v", raw, err)
		}
	}
	refused := map[string]pictureError{
		"http://lh3.googleusercontent.com/a":                             errPicURL,
		"https://lh3.googleusercontent.com:8443/a":                       errPicURL,
		"https://lh3.googleusercontent.com:80/a":                         errPicURL,
		"https://evil.example/lh3.googleusercontent.com":                 errPicHost,
		"https://lh3.googleusercontent.com.evil.example/a":               errPicHost, // suffix of an allowed name is not it
		"https://xlh3.googleusercontent.com/a":                           errPicHost, // nor is a name ending in one
		"https://googleusercontent.com/a":                                errPicHost, // a parent domain is not allowed
		"https://lh3.googleusercontent.com./a":                           errPicHost, // trailing dot
		"https://lh3.googleusercontent.com@evil.example/a":               errPicURL,  // userinfo@
		"https://user@lh3.googleusercontent.com/a":                       errPicURL,
		"https://K.kakaocdn.net/a":                                       errPicHost, // KELVIN SIGN lower-cases to k
		"https://xn--k-ixa.kakaocdn.net/a":                               errPicHost,
		"https://lh3.googleusercontent.com/" + strings.Repeat("a", 2048): errPicURL,
		"javascript:alert(1)":                                            errPicURL,
		"//lh3.googleusercontent.com/a":                                  errPicURL,
		"https://127.0.0.1/a":                                            errPicHost,
	}
	for raw, want := range refused {
		if _, _, err := f.check(raw); !errors.Is(err, want) {
			t.Errorf("%s: err = %v, want %v", raw, err, want)
		}
	}
}

// The loopback relaxation exists only when the issuer is loopback http.
func TestPicture_relaxationNeedsALoopbackIssuer(t *testing.T) {
	raw := "http://127.0.0.1:9000/_fake/picture/ok"
	prod := &pictureFetcher{hosts: []string{"127.0.0.1"}, relaxedOrigin: relaxedOriginFor("https://auth.betterax.net")}
	if prod.relaxedOrigin != "" {
		t.Fatalf("an https issuer gave relaxed origin %q", prod.relaxedOrigin)
	}
	if _, _, err := prod.check(raw); !errors.Is(err, errPicURL) {
		t.Fatalf("https issuer: %s err = %v, want refused", raw, err)
	}
	test := &pictureFetcher{hosts: []string{"127.0.0.1"}, relaxedOrigin: relaxedOriginFor("http://127.0.0.1:9000")}
	if _, relaxed, err := test.check(raw); err != nil || !relaxed {
		t.Fatalf("loopback issuer: relaxed %v err %v", relaxed, err)
	}
	if _, _, err := test.check("http://127.0.0.1:9001/x"); !errors.Is(err, errPicURL) {
		t.Fatalf("another port of the loopback host was relaxed too: %v", err)
	}
	empty := &pictureFetcher{relaxedOrigin: relaxedOriginFor("http://127.0.0.1:9000")}
	if _, _, err := empty.check(raw); !errors.Is(err, errPicHost) {
		t.Fatalf("an empty host list let the relaxed origin through: %v", err)
	}
}

// registryPrefixes reads every address block of an IANA Special-Purpose
// Address Registry CSV (testdata/README.md). A block that does not parse
// fails the test rather than being skipped.
func registryPrefixes(t *testing.T, file string) []netip.Prefix {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", file))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	rows, err := csv.NewReader(f).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) < 2 || rows[0][0] != "Address Block" {
		t.Fatalf("%s: not the registry's CSV (%d rows)", file, len(rows))
	}
	var out []netip.Prefix
	for i, row := range rows[1:] {
		for _, block := range strings.Split(row[0], ",") {
			block = strings.TrimSpace(footnote.ReplaceAllString(block, ""))
			p, err := netip.ParsePrefix(block)
			if err != nil {
				t.Fatalf("%s line %d: address block %q does not parse: %v", file, i+2, row[0], err)
			}
			out = append(out, p)
		}
	}
	if len(out) == 0 {
		t.Fatalf("%s: no address block read", file)
	}
	return out
}

var footnote = regexp.MustCompile(`\s*\[\d+\]`)

// lastAddr is the highest address in p.
func lastAddr(p netip.Prefix) netip.Addr {
	b := p.Masked().Addr().AsSlice()
	for i := p.Bits(); i < len(b)*8; i++ {
		b[i/8] |= 0x80 >> (i % 8)
	}
	a, _ := netip.AddrFromSlice(b)
	return a
}

// midAddr is the address half way through p.
func midAddr(p netip.Prefix) netip.Addr {
	b := p.Masked().Addr().AsSlice()
	if p.Bits() < len(b)*8 {
		b[p.Bits()/8] |= 0x80 >> (p.Bits() % 8)
	}
	a, _ := netip.AddrFromSlice(b)
	return a
}

// E-80 §2.6: every block of both IANA registries — first, middle and last
// address — is refused at connect time, except the IPv4-mapped block, whose
// addresses are judged by the IPv4 address they carry. The source is IANA's own file, not
// a list copied by hand, so a block missing from blockedPrefixes fails here.
func TestPicture_registryIsRefused(t *testing.T) {
	for _, file := range []string{"iana-ipv4-special-registry-1.csv", "iana-ipv6-special-registry-1.csv"} {
		prefixes := registryPrefixes(t, file)
		t.Logf("%s: %d address blocks", file, len(prefixes))
		for _, p := range prefixes {
			for _, a := range []netip.Addr{p.Masked().Addr(), midAddr(p), lastAddr(p)} {
				if p == netip.MustParsePrefix("::ffff:0:0/96") {
					// IPv4-mapped: refused exactly when the IPv4 address is.
					if blockedIP(a.AsSlice()) != blockedIP(a.Unmap().AsSlice()) {
						t.Errorf("%s: %s and %s are judged differently", p, a, a.Unmap())
					}
					continue
				}
				if err := guardAddress("tcp", net.JoinHostPort(a.String(), "443"), nil); err == nil {
					t.Errorf("%s (registry block %s) is not refused", a, p)
				}
			}
		}
	}
}

// Ranges refused beyond the registries, and what must still connect.
func TestPicture_blockedAddresses(t *testing.T) {
	for _, a := range []string{
		"224.0.0.1", "239.255.255.250", // IPv4 multicast
		"ff02::1", "ff0e::1", // IPv6 multicast
		"fec0::1", "feff:ffff::1", // site-local
		"::a00:1", "::8.8.8.8", // IPv4-compatible
		"::ffff:0:a00:1", "::ffff:0:808:808", // IPv4-translated
		"::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", // IPv4-mapped, refused
	} {
		if !blockedIP(net.ParseIP(a)) {
			t.Errorf("%s is not refused", a)
		}
	}
	for _, a := range []string{
		"1.1.1.1", "142.250.196.97", "211.249.220.24", "::ffff:1.1.1.1", "::ffff:142.250.196.97",
		"2404:6800:4004:80a::2001", "2606:4700:4700::1111", "2001:4860:4860::8888",
		// next to a refused range
		"9.255.255.255", "11.0.0.0", "100.63.255.255", "100.128.0.0", "172.15.255.255", "172.32.0.0",
		"192.0.1.255", "198.17.255.255", "198.20.0.0", "223.255.255.255",
		"3ffe:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "3fff:1000::", "2001:200::", "2003::", "fbff:ffff::1",
		"100:0:0:2::", "64:ff9b:2::",
	} {
		if blockedIP(net.ParseIP(a)) {
			t.Errorf("public %s is refused", a)
		}
	}
}

// The address check runs on the resolved address at connect time: an allowed
// name that resolves to this machine is refused there.
func TestPicture_resolvedLoopbackIsRefusedAtConnect(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { hits.Add(1) }))
	defer srv.Close()
	_, port, _ := net.SplitHostPort(srv.Listener.Addr().String())
	f := &pictureFetcher{hosts: []string{"localhost"}}
	u, relaxed, err := f.check("https://localhost/a")
	if err != nil {
		t.Fatal(err)
	}
	u.Host = "localhost:" + port // reach the live listener; check() is not consulted again
	if _, err := f.connect(context.Background(), u, relaxed); !errors.Is(err, errPicAddress) {
		t.Fatalf("connect = %v, want %v", err, errPicAddress)
	}
	if hits.Load() != 0 {
		t.Fatal("the request reached the loopback listener")
	}
}

func TestPicture_fetchSendsNoCredentials(t *testing.T) {
	want := pngBytes(t, 8, 8)
	var hdr http.Header
	f, _ := tlsPictureServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hdr = r.Header.Clone()
		_, _ = w.Write(want)
	}))
	got, err := f.fetch(context.Background(), "https://example.com/p.png")
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("fetch = %d bytes, %v", len(got), err)
	}
	for _, h := range []string{"Cookie", "Authorization", "Referer", "Proxy-Authorization"} {
		if hdr.Get(h) != "" {
			t.Errorf("the request carried %s", h)
		}
	}
}

func TestPicture_redirects(t *testing.T) {
	img := pngBytes(t, 4, 4)
	f, hits := tlsPictureServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/r1":
			http.Redirect(w, r, "/r2", http.StatusFound)
		case "/r2":
			http.Redirect(w, r, "/r3", http.StatusMovedPermanently)
		case "/r3":
			http.Redirect(w, r, "/img", http.StatusTemporaryRedirect)
		case "/r0":
			http.Redirect(w, r, "/r1", http.StatusFound)
		case "/away":
			http.Redirect(w, r, "https://evil.example/img", http.StatusFound)
		case "/http":
			http.Redirect(w, r, "http://example.com/img", http.StatusFound)
		case "/port":
			http.Redirect(w, r, "https://example.com:8443/img", http.StatusFound)
		case "/img":
			_, _ = w.Write(img)
		}
	}))
	if b, err := f.fetch(context.Background(), "https://example.com/r1"); err != nil || !bytes.Equal(b, img) {
		t.Fatalf("three redirects: %v", err)
	}
	for path, want := range map[string]pictureError{"/r0": errPicRedirects, "/away": errPicHost, "/http": errPicURL, "/port": errPicURL} {
		before := hits.Load()
		if _, err := f.fetch(context.Background(), "https://example.com"+path); !errors.Is(err, want) {
			t.Errorf("%s: err = %v, want %v", path, err, want)
		}
		if path != "/r0" && hits.Load()-before != 1 {
			t.Errorf("%s: %d requests, want only the first", path, hits.Load()-before)
		}
	}
}

func TestPicture_answersRefused(t *testing.T) {
	f, _ := tlsPictureServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/404":
			http.NotFound(w, r)
		case "/big":
			_, _ = w.Write(bytes.Repeat([]byte{0xff}, pictureMaxBody+10))
		case "/bigdeclared":
			w.Header().Set("Content-Length", "5000000")
			_, _ = w.Write([]byte("x"))
		}
	}))
	for path, want := range map[string]pictureError{"/404": errPicStatus, "/big": errPicTooLarge, "/bigdeclared": errPicTooLarge} {
		if _, err := f.fetch(context.Background(), "https://example.com"+path); !errors.Is(err, want) {
			t.Errorf("%s: err = %v, want %v", path, err, want)
		}
	}
}

func TestPicture_timeout(t *testing.T) {
	block := make(chan struct{})
	f, _ := tlsPictureServer(t, http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-block }))
	defer close(block)
	f.timeout = 200_000_000
	if _, err := f.fetch(context.Background(), "https://example.com/slow"); !errors.Is(err, errPicConnect) {
		t.Fatalf("err = %v, want %v", err, errPicConnect)
	}
}

func TestReencode(t *testing.T) {
	big := pngBytes(t, 600, 300)
	out, err := reencodeAvatar(big)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(out, big) {
		t.Fatal("the downloaded bytes came back unchanged")
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(out))
	if err != nil || cfg.Width != avatarSide || cfg.Height != avatarSide/2 {
		t.Fatalf("output %dx%d %v, want a %dx%d jpeg", cfg.Width, cfg.Height, err, avatarSide, avatarSide/2)
	}
	small, err := reencodeAvatar(pngBytes(t, 10, 20))
	if c, _ := jpeg.DecodeConfig(bytes.NewReader(small)); err != nil || c.Width != 10 || c.Height != 20 {
		t.Fatalf("small image: %v %dx%d", err, c.Width, c.Height)
	}
	var jb bytes.Buffer
	_ = jpeg.Encode(&jb, image.NewGray(image.Rect(0, 0, 5, 5)), nil)
	if _, err := reencodeAvatar(jb.Bytes()); err != nil {
		t.Fatalf("jpeg: %v", err)
	}
}

func TestReencode_refusals(t *testing.T) {
	// A PNG header claiming 50000×50000 pixels: refused before any decode.
	bomb := pngBytes(t, 1, 1)
	bomb[16], bomb[17], bomb[18], bomb[19] = 0, 0, 0xc3, 0x50
	bomb[20], bomb[21], bomb[22], bomb[23] = 0, 0, 0xc3, 0x50
	wide := pngBytes(t, 1, 1)
	wide[18], wide[19] = 0x13, 0x88 // 5000 wide
	square := pngBytes(t, 1, 1)     // 3000×3000: each side within the cap, the pixel count over it
	square[18], square[19], square[22], square[23] = 0x0b, 0xb8, 0x0b, 0xb8
	for _, b := range [][]byte{bomb, wide, square} {
		binary.BigEndian.PutUint32(b[29:33], crc32.ChecksumIEEE(b[12:29]))
	}
	gif := []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")
	for name, tc := range map[string]struct {
		b    []byte
		want pictureError
	}{
		"html":            {[]byte("<html>not an image</html>"), errPicFormat},
		"gif":             {gif, errPicFormat},
		"svg":             {[]byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), errPicFormat},
		"empty":           {nil, errPicFormat},
		"pixel bomb":      {bomb, errPicPixels},
		"side over limit": {wide, errPicPixels},
		"pixels over cap": {square, errPicPixels},
		"truncated png":   {pngBytes(t, 50, 50)[:60], errPicDecode},
	} {
		if _, err := reencodeAvatar(tc.b); !errors.Is(err, tc.want) {
			t.Errorf("%s: err = %v, want %v", name, err, tc.want)
		}
	}
}
