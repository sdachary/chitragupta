package utils

import (
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"strings"

	_ "github.com/lib/pq"
)

// DB holds the database connection
var DB *sql.DB

// GetSupabaseAdmin returns the database connection
// In the Go migration, this replaces the Supabase JS client with direct PostgreSQL connection
func GetSupabaseAdmin() (*sql.DB, error) {
	if DB != nil {
		return DB, nil
	}

	supabaseURL := os.Getenv("SUPABASE_URL")
	if supabaseURL == "" {
		return nil, fmt.Errorf("CONFIG_ERROR: SUPABASE_URL is required")
	}

	serviceRoleKey := os.Getenv("SUPABASE_SERVICE_ROLE_KEY")
	if serviceRoleKey == "" {
		return nil, fmt.Errorf("CONFIG_ERROR: SUPABASE_SERVICE_ROLE_KEY is required")
	}

	schema := os.Getenv("SUPABASE_SCHEMA")
	if schema == "" {
		schema = "public"
	}

	// Build connection string
	// Format: postgres://user:password@host:port/database?options
	// For Supabase, we typically use the connection string from environment
	connStr := os.Getenv("DATABASE_URL")
	if connStr == "" {
		// Fallback: construct from Supabase URL
		// Note: This is a simplified version. In production, you should use
		// the actual connection string provided by Supabase
		return nil, fmt.Errorf("CONFIG_ERROR: DATABASE_URL is required for direct PostgreSQL connection")
	}

	// Add search_path to connection string
	sep := "?"
	if strings.Contains(connStr, "?") {
		sep = "&"
	}
	connStr = fmt.Sprintf("%s%soptions=-c%%20search_path=%s", connStr, sep, url.QueryEscape(schema))

	// Open connection
	db, err := sql.Open("postgres", connStr)
	if err != nil {
		return nil, fmt.Errorf("failed to open database: %w", err)
	}

	// Test connection
	if err := db.Ping(); err != nil {
		return nil, fmt.Errorf("failed to ping database: %w", err)
	}

	DB = db
	return DB, nil
}

// GetApiDB returns the API database connection
// This is the main entry point for database access in handlers
func GetApiDB() (*sql.DB, error) {
	db, err := GetSupabaseAdmin()
	if err != nil {
		return nil, err
	}
	return db, nil
}

// CloseDB closes the database connection
func CloseDB() error {
	if DB != nil {
		err := DB.Close()
		DB = nil
		return err
	}
	return nil
}

// BeginTransaction begins a new database transaction
func BeginTransaction() (*sql.Tx, error) {
	db, err := GetApiDB()
	if err != nil {
		return nil, err
	}
	return db.Begin()
}