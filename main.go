package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"chitragupta/api"
	"chitragupta/api/middleware"
	"chitragupta/api/utils"
	"chitragupta/api/worker"
)

func main() {
	db, err := utils.GetApiDB()
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	defer db.Close()

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	staticDir := os.Getenv("STATIC_DIR")
	if staticDir == "" {
		staticDir = "out"
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	mux := newMux(db, staticDir)
	startScheduler(ctx, db)

	rateLimited := middleware.RateLimitMiddleware(100, 60, mux.ServeHTTP)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			rateLimited(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
	server := &http.Server{
		Addr:              ":" + port,
		Handler:           worker.WorkerMiddleware(handler, splitOrigins(os.Getenv("ALLOWED_ORIGINS"))),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdownCtx)
	}()

	log.Printf("chitragupta serving API and static assets on :%s", port)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("serve: %v", err)
	}
}

// newMux wires the health probes, the complete Go API, the cron trigger and the
// Next.js static export with SPA fallback.
func newMux(db *sql.DB, staticDir string) *http.ServeMux {
	mux := http.NewServeMux()
	worker.RegisterWorkerRoutes(mux, db)
	api.RegisterAllRoutes(mux, db)

	mux.HandleFunc("POST /run", func(w http.ResponseWriter, r *http.Request) {
		secret := os.Getenv("CRON_SECRET")
		if secret == "" || r.Header.Get("X-Cron-Secret") != secret {
			utils.ErrorResponse(w, "UNAUTHORIZED", utils.ErrorDetails{Message: "Unauthorized"})
			return
		}
		if err := worker.HandleScheduled(db); err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		utils.SuccessResponse(w, map[string]interface{}{"ok": true, "at": time.Now().UTC().Format(time.RFC3339)})
	})

	mux.Handle("/", staticHandler(staticDir))
	return mux
}

// staticHandler serves the Next.js export, falling back to index.html for SPA
// routes and refusing to expose server-only files.
func staticHandler(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		base := path.Base(r.URL.Path)
		if base == "_worker.js" || base == "_redirects" || base == "_headers" || strings.HasPrefix(base, ".") {
			http.NotFound(w, r)
			return
		}
		rel := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if !strings.HasPrefix(rel, "..") {
			if info, err := os.Stat(filepath.Join(dir, rel)); err == nil && !info.IsDir() {
				files.ServeHTTP(w, r)
				return
			}
		}
		if strings.Contains(base, ".") {
			http.NotFound(w, r)
			return
		}
		serveIndex(w, r, dir)
	})
}

func serveIndex(w http.ResponseWriter, r *http.Request, dir string) {
	f, err := os.Open(filepath.Join(dir, "index.html"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	http.ServeContent(w, r, "index.html", info.ModTime(), f)
}

func startScheduler(ctx context.Context, db *sql.DB) {
	// ponytail: single-node daily schedule; on multiple replicas use an external
	// cron calling POST /run or a leader lock so jobs do not run twice.
	go func() {
		for {
			now := time.Now().UTC()
			next := time.Date(now.Year(), now.Month(), now.Day(), 2, 0, 0, 0, time.UTC)
			if !now.Before(next) {
				next = next.Add(24 * time.Hour)
			}
			timer := time.NewTimer(time.Until(next))
			select {
			case <-ctx.Done():
				timer.Stop()
				return
			case <-timer.C:
				if err := worker.HandleScheduled(db); err != nil {
					log.Printf("scheduled jobs: %v", err)
				}
			}
		}
	}()
}

func splitOrigins(s string) []string {
	if s == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
