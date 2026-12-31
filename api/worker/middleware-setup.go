package worker

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"time"

	"chitragupta/api/utils"
)

// WorkerMiddleware wraps an http.Handler with the worker-wide middleware:
// a request id, security headers, and CORS. Per-path rate limiting is applied
// at route registration via the api/middleware package.
func WorkerMiddleware(next http.Handler, allowedOrigins []string) http.Handler {
	if len(allowedOrigins) == 0 {
		allowedOrigins = []string{"https://chitragupta.vayalabs.in", "http://localhost:5173"}
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Request id
		r.Header.Set("X-Request-Id", "req-"+time.Now().UTC().Format("20060102150405")+"-"+randString(9))

		// CORS
		origin := r.Header.Get("Origin")
		if origin != "" {
			for _, allowed := range allowedOrigins {
				if allowed == origin {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
					w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
					w.Header().Set("Access-Control-Max-Age", "86400")
					w.Header().Add("Vary", "Origin")
					break
				}
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}

		// Security headers
		for key, value := range utils.SecurityHeadersForPath(r.URL.Path) {
			w.Header().Set(key, value)
		}

		next.ServeHTTP(w, r)
	})
}

// writeJSON writes a JSON response with the given status.
func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// HealthHandler is the liveness probe. Registered BEFORE rate limiting so
// probes never 429. Exposes only the dev/live label, never the URL or a secret.
func HealthHandler(w http.ResponseWriter, r *http.Request) {
	environment := os.Getenv("ENVIRONMENT")
	if environment == "" {
		environment = "unknown"
	}
	database := "live"
	if strings.Contains(os.Getenv("SUPABASE_URL"), "/dev") {
		database = "dev"
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":          true,
		"environment": environment,
		"database":    database,
	})
}

// ReadyHandler is the readiness probe: confirms the database is reachable.
func ReadyHandler(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var id string
		err := db.QueryRow(`SELECT id FROM workspaces LIMIT 1`).Scan(&id)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]interface{}{"ok": false, "db": false})
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"ok": true, "db": true})
	}
}

// RegisterWorkerRoutes registers the worker-level routes: health, readiness and
// the legacy static-html redirects to the canonical Next.js pages.
func RegisterWorkerRoutes(mux *http.ServeMux, db *sql.DB) {
	mux.HandleFunc("/api/health", HealthHandler)
	mux.HandleFunc("/api/ready", ReadyHandler(db))

	redirects := map[string]string{
		"/terms.html":           "/terms",
		"/privacy.html":         "/privacy",
		"/guide.html":           "/guide",
		"/security.html":        "/security",
		"/dpo.html":             "/dpo",
		"/privacy-settings.html": "/settings",
		"/privacy-settings":     "/settings",
	}
	for from, to := range redirects {
		mux.HandleFunc(from, func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, to, http.StatusMovedPermanently)
		})
	}
}

// randString returns a short random alphanumeric string.
func randString(n int) string {
	const letters = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		for i := range b {
			b[i] = letters[time.Now().UnixNano()%int64(len(letters))]
		}
		return string(b)
	}
	for i := range b {
		b[i] = letters[int(b[i])%len(letters)]
	}
	return string(b)
}