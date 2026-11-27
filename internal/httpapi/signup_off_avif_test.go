//go:build !noavif

package httpapi

// signupOffBuild picks the recording made with the same build tags: the
// settings body carries avif_enabled, which -tags noavif turns off.
const signupOffBuild = ""
