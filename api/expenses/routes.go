package expenses

import (
	"database/sql"
	"net/http"
)

// RegisterExpenseRoutes registers all expense-related routes
func RegisterExpenseRoutes(mux *http.ServeMux, db *sql.DB) {
	// Token-guarded, workspace-scoped one-shot backfill
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/expenses/category-examples/backfill") {
			orgID := extractOrgID(r.URL.Path)
			result, err := BackfillCategoryExamplesHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Read-only suggestion for an expense being entered
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/expenses/categorize") {
			orgID := extractOrgID(r.URL.Path)
			result, err := CategorizeExpenseHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// Helper functions
func extractOrgID(path string) string {
	// Extract org_id from path like /api/v1/organizations/{org_id}/...
	parts := splitPath(path)
	for i, part := range parts {
		if part == "organizations" && i+1 < len(parts) {
			return parts[i+1]
		}
	}
	return ""
}

func hasSuffix(path, suffix string) bool {
	return len(path) >= len(suffix) && path[len(path)-len(suffix):] == suffix
}

func splitPath(path string) []string {
	parts := []string{}
	current := ""
	for _, char := range path {
		if char == '/' {
			if current != "" {
				parts = append(parts, current)
				current = ""
			}
		} else {
			current += string(char)
		}
	}
	if current != "" {
		parts = append(parts, current)
	}
	return parts
}

func JSONResponse(w http.ResponseWriter, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	// In a real implementation, this would use json.NewEncoder(w).Encode(data)
}