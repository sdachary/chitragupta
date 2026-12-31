package utils

import (
	"fmt"
	"net/url"
	"os"
	"strings"
)

// EnvConfig represents the validated environment configuration
type EnvConfig struct {
	SupabaseURL                 string
	SupabaseAnonKey             string
	SupabaseServiceRoleKey      string
	SupabaseSchema              string
	Environment                 string
	AllowedOrigins              string
	ResendAPIKey                string
	AdminEmails                 string
	CronSecret                  string
	NextPublicAppName           string
	NextPublicChitraguptaAPIURL string
	NextPublicSupabaseURL       string
	NextPublicSupabaseAnonKey   string
}

// ValidateEnv validates environment variables
func ValidateEnv() (*EnvConfig, error) {
	errors := []ValidationError{}

	// Required fields
	supabaseURL := os.Getenv("SUPABASE_URL")
	if supabaseURL == "" {
		errors = append(errors, ValidationError{Field: "SUPABASE_URL", Message: "Must be a valid Supabase URL"})
	} else if _, err := url.Parse(supabaseURL); err != nil {
		errors = append(errors, ValidationError{Field: "SUPABASE_URL", Message: "Must be a valid Supabase URL"})
	}

	supabaseAnonKey := os.Getenv("SUPABASE_ANON_KEY")
	if supabaseAnonKey == "" {
		errors = append(errors, ValidationError{Field: "SUPABASE_ANON_KEY", Message: "SUPABASE_ANON_KEY is required"})
	}

	nextPublicChitraguptaAPIURL := os.Getenv("NEXT_PUBLIC_CHITRAGUPTA_API_URL")
	if nextPublicChitraguptaAPIURL == "" {
		errors = append(errors, ValidationError{Field: "NEXT_PUBLIC_CHITRAGUPTA_API_URL", Message: "Must be a valid URL"})
	} else if _, err := url.Parse(nextPublicChitraguptaAPIURL); err != nil {
		errors = append(errors, ValidationError{Field: "NEXT_PUBLIC_CHITRAGUPTA_API_URL", Message: "Must be a valid URL"})
	}

	nextPublicSupabaseURL := os.Getenv("NEXT_PUBLIC_SUPABASE_URL")
	if nextPublicSupabaseURL == "" {
		errors = append(errors, ValidationError{Field: "NEXT_PUBLIC_SUPABASE_URL", Message: "Must be a valid URL"})
	} else if _, err := url.Parse(nextPublicSupabaseURL); err != nil {
		errors = append(errors, ValidationError{Field: "NEXT_PUBLIC_SUPABASE_URL", Message: "Must be a valid URL"})
	}

	nextPublicSupabaseAnonKey := os.Getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
	if nextPublicSupabaseAnonKey == "" {
		errors = append(errors, ValidationError{Field: "NEXT_PUBLIC_SUPABASE_ANON_KEY", Message: "NEXT_PUBLIC_SUPABASE_ANON_KEY is required"})
	}

	// If there are errors, return them
	if len(errors) > 0 {
		messages := []string{}
		for _, e := range errors {
			messages = append(messages, e.Error())
		}
		return nil, fmt.Errorf("Environment validation failed:\n%s", strings.Join(messages, "\n"))
	}

	// Optional fields with defaults
	supabaseSchema := os.Getenv("SUPABASE_SCHEMA")
	if supabaseSchema == "" {
		supabaseSchema = "chitragupta"
	}

	environment := os.Getenv("ENVIRONMENT")
	if environment == "" {
		environment = "production"
	}

	// Validate environment value
	validEnvironments := map[string]bool{
		"development": true,
		"staging":     true,
		"production":  true,
	}
	if !validEnvironments[environment] {
		environment = "production"
	}

	nextPublicAppName := os.Getenv("NEXT_PUBLIC_APP_NAME")
	if nextPublicAppName == "" {
		nextPublicAppName = "chitragupta"
	}

	return &EnvConfig{
		SupabaseURL:                 supabaseURL,
		SupabaseAnonKey:             supabaseAnonKey,
		SupabaseServiceRoleKey:      os.Getenv("SUPABASE_SERVICE_ROLE_KEY"),
		SupabaseSchema:              supabaseSchema,
		Environment:                 environment,
		AllowedOrigins:              os.Getenv("ALLOWED_ORIGINS"),
		ResendAPIKey:                os.Getenv("RESEND_API_KEY"),
		AdminEmails:                 os.Getenv("ADMIN_EMAILS"),
		CronSecret:                  os.Getenv("CRON_SECRET"),
		NextPublicAppName:           nextPublicAppName,
		NextPublicChitraguptaAPIURL: nextPublicChitraguptaAPIURL,
		NextPublicSupabaseURL:       nextPublicSupabaseURL,
		NextPublicSupabaseAnonKey:   nextPublicSupabaseAnonKey,
	}, nil
}

// MustValidateEnv validates environment variables and panics on error
func MustValidateEnv() *EnvConfig {
	config, err := ValidateEnv()
	if err != nil {
		panic(err)
	}
	return config
}