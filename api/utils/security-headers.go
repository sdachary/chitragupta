package utils

import (
	"net/http"
	"strings"
)

// InlineStyleHashes and InlineScriptHashes would be loaded from generated file
// For now, we'll use placeholder values
var inlineStyleHashes = []string{}
var inlineScriptHashes = []string{}

// BuildCSP builds the Content Security Policy string
func BuildCSP() string {
	styleHashes := make([]string, len(inlineStyleHashes))
	for i, h := range inlineStyleHashes {
		styleHashes[i] = "'sha256-" + h + "'"
	}

	scriptHashes := make([]string, len(inlineScriptHashes))
	for i, h := range inlineScriptHashes {
		scriptHashes[i] = "'sha256-" + h + "'"
	}

	cspParts := []string{
		"default-src 'self'",
		"script-src 'self' " + strings.Join(scriptHashes, " "),
		"style-src 'self' https://fonts.googleapis.com",
		"style-src-attr 'unsafe-hashes' " + strings.Join(styleHashes, " "),
		"img-src 'self' data: https:",
		"font-src 'self' https://fonts.gstatic.com data:",
		"connect-src 'self'",
		"object-src 'none'",
		"frame-ancestors 'none'",
		"base-uri 'self'",
		"form-action 'self'",
		"upgrade-insecure-requests",
	}

	return strings.Join(cspParts, "; ")
}

// SecurityHeaders returns the base security headers
func SecurityHeaders() map[string]string {
	return map[string]string{
		"X-Content-Type-Options":              "nosniff",
		"X-Frame-Options":                     "DENY",
		"Referrer-Policy":                     "strict-origin-when-cross-origin",
		"Strict-Transport-Security":           "max-age=31536000; includeSubDomains; preload",
		"Permissions-Policy":                  "camera=(), microphone=(), geolocation=(), payment=()",
		"Cross-Origin-Opener-Policy":          "same-origin",
		"Cross-Origin-Resource-Policy":        "same-origin",
		"X-Permitted-Cross-Domain-Policies":   "none",
	}
}

// SecurityHeadersWithCSP returns security headers including CSP
func SecurityHeadersWithCSP() map[string]string {
	headers := SecurityHeaders()
	headers["Content-Security-Policy"] = BuildCSP()
	return headers
}

// SecurityHeadersForPath returns security headers for a specific path
// Currently returns the same headers for all paths
func SecurityHeadersForPath(pathname string) map[string]string {
	return SecurityHeadersWithCSP()
}

// SetSecurityHeaders sets the security headers on an HTTP response
func SetSecurityHeaders(w http.ResponseWriter) {
	headers := SecurityHeadersWithCSP()
	for key, value := range headers {
		w.Header().Set(key, value)
	}
}

// SetSecurityHeadersForPath sets security headers for a specific path
func SetSecurityHeadersForPath(w http.ResponseWriter, pathname string) {
	headers := SecurityHeadersForPath(pathname)
	for key, value := range headers {
		w.Header().Set(key, value)
	}
}