package api_test

import (
	"database/sql"
	"net/http"
	"testing"

	"chitragupta/api"
)

// TestRegisterAllRoutes proves the API route registrars do not collide on a
// pattern: http.ServeMux panics on duplicate registration at startup.
func TestRegisterAllRoutes(t *testing.T) {
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("route registration panicked on a duplicate pattern: %v", r)
		}
	}()
	var db *sql.DB
	api.RegisterAllRoutes(http.NewServeMux(), db)
}
