package dpdp

import (
	"database/sql"
	"net/http"
	"strings"

	"chitragupta/api/dpdp/handlers"
)

// RegisterDpdpRoutes registers all DPDP-related routes
func RegisterDpdpRoutes(mux *http.ServeMux, db *sql.DB) {
	// Consent routes
	mux.HandleFunc("/api/v1/dpdp/consent", func(w http.ResponseWriter, r *http.Request) {
		userID := getUserID(r)
		switch r.Method {
		case http.MethodGet:
			result, err := handlers.GetConsentHandler(w, r, db, userID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		case http.MethodPost:
			var input handlers.ConsentInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.UpdateConsentHandler(w, r, db, userID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Data access/export route
	mux.HandleFunc("/api/v1/dpdp/access", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.ExportDataHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Deletion routes
	mux.HandleFunc("/api/v1/dpdp/erasure", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.RequestDeletionHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/dpdp/deletion-status", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.GetDeletionStatusHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/dpdp/cancel-deletion", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		result, err := handlers.CancelDeletionHandler(w, r, db)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/dpdp/cancel-deletion-auth", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.CancelDeletionAuthHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Grievance routes
	mux.HandleFunc("/api/v1/dpdp/grievance", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.CreateGrievanceHandler(w, r, db, &userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/dpdp/grievance/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		// Extract ID from path
		parts := strings.Split(r.URL.Path, "/")
		grievanceID := parts[len(parts)-1]
		result, err := handlers.GetGrievanceStatusHandler(w, r, db, grievanceID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Correction route
	mux.HandleFunc("/api/v1/dpdp/correction", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.CorrectionHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Customer erasure routes (public)
	mux.HandleFunc("/api/v1/dpdp/customer-erasure", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPost:
			result, err := handlers.RequestCustomerErasureHandler(w, r, db)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	mux.HandleFunc("/api/v1/dpdp/customer-erasure/verify", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		result, err := handlers.VerifyCustomerErasureHandler(w, r, db)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Customer erasure routes (authenticated, organization-scoped)
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.URL.Path, "/customer-erasure") {
			return
		}

		orgID := extractOrgID(r.URL.Path)
		userID := getUserID(r)

		switch r.Method {
		case http.MethodGet:
			result, err := handlers.ListCustomerErasureRequestsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		case http.MethodPost:
			result, err := handlers.CreateCustomerErasureHandler(w, r, db, orgID, &userID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// GetClientIP extracts the client IP from the request
func GetClientIP(r *http.Request) string {
	ip := r.Header.Get("CF-Connecting-IP")
	if ip != "" {
		return ip
	}

	ip = r.Header.Get("X-Forwarded-For")
	if ip != "" {
		parts := strings.Split(ip, ",")
		return strings.TrimSpace(parts[0])
	}

	return "127.0.0.1"
}

// GetUserAgent extracts the user agent from the request
func GetUserAgent(r *http.Request) string {
	return r.Header.Get("User-Agent")
}

// Helper functions
func extractOrgID(path string) string {
	parts := strings.Split(path, "/")
	for i, part := range parts {
		if part == "organizations" && i+1 < len(parts) {
			return parts[i+1]
		}
	}
	return ""
}

func getUserID(r *http.Request) string {
	// In a real implementation, this would extract user ID from auth middleware
	// For now, return a placeholder
	return "user_id"
}

func decodeJSON(body interface{}, v interface{}) error {
	// In a real implementation, this would use json.NewDecoder
	// For now, just a placeholder
	return nil
}

func JSONResponse(w http.ResponseWriter, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	// In a real implementation, this would use json.NewEncoder(w).Encode(data)
}