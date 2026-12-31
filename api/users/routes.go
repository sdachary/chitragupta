package users

import (
	"database/sql"
	"net/http"
	"strings"

	"chitragupta/api/users/handlers"
)

// RegisterUserRoutes registers all user-related routes
func RegisterUserRoutes(mux *http.ServeMux, db *sql.DB) {
	// 2FA routes
	mux.HandleFunc("/api/v1/auth/2fa/setup", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		email := getUserEmail(r)
		result, err := handlers.Setup2FAHandler(w, r, db, userID, email)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/auth/2fa/verify", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.Verify2FAHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/auth/2fa/disable", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.Disable2FAHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/auth/2fa/status", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		email := getUserEmail(r)
		result, err := handlers.Get2FAStatusHandler(w, r, db, userID, email)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Phone OTP routes
	mux.HandleFunc("/api/v1/auth/phone/send", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.SendPhoneOTPHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/auth/phone/verify", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.VerifyPhoneOTPHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/auth/phone/status", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.GetPhoneStatusHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/auth/phone", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodDelete {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.RemovePhoneHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Organization-scoped routes
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		orgID := extractOrgID(r.URL.Path)

		path := r.URL.Path

		switch {
		case strings.HasSuffix(path, "/reconciliation") && r.Method == http.MethodGet:
			result, err := handlers.GetReconciliationHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.HasSuffix(path, "/budgets") && r.Method == http.MethodPost:
			result, err := handlers.CreateBudgetHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.HasSuffix(path, "/budgets") && r.Method == http.MethodGet:
			result, err := handlers.ListBudgetsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.Contains(path, "/budgets/") && strings.HasSuffix(path, "/status") && r.Method == http.MethodGet:
			budgetID := extractIDFromPath(path, "/budgets/")
			result, err := handlers.GetBudgetStatusHandler(w, r, db, orgID, budgetID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.Contains(path, "/budgets/alerts") && strings.HasSuffix(path, "/read") && r.Method == http.MethodPut:
			alertID := extractIDFromPath(path, "/alerts/")
			result, err := handlers.ReadBudgetAlertHandler(w, r, db, alertID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.Contains(path, "/budgets/alerts") && strings.HasSuffix(path, "/dismiss") && r.Method == http.MethodPut:
			alertID := extractIDFromPath(path, "/alerts/")
			result, err := handlers.DismissBudgetAlertHandler(w, r, db, alertID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.Contains(path, "/budgets/alerts") && r.Method == http.MethodGet:
			result, err := handlers.ListBudgetAlertsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.Contains(path, "/budgets/") && r.Method == http.MethodPut:
			budgetID := extractIDFromPath(path, "/budgets/")
			result, err := handlers.UpdateBudgetHandler(w, r, db, budgetID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.Contains(path, "/budgets/") && r.Method == http.MethodGet:
			budgetID := extractIDFromPath(path, "/budgets/")
			result, err := handlers.GetBudgetHandler(w, r, db, orgID, budgetID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.HasSuffix(path, "/audit-logs") && r.Method == http.MethodGet:
			result, err := handlers.GetAuditLogsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)

		case strings.HasSuffix(path, "/monitoring/errors") && r.Method == http.MethodGet:
			result, err := handlers.GetMonitoringErrorsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// User routes
	mux.HandleFunc("/api/v1/users/register", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		result, err := handlers.RegisterUserHandler(w, r, db)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/users/me", func(w http.ResponseWriter, r *http.Request) {
		userID := getUserID(r)
		switch r.Method {
		case http.MethodGet:
			result, err := handlers.GetMyProfileHandler(w, r, db, userID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		case http.MethodPatch:
			result, err := handlers.UpdateMyProfileHandler(w, r, db, userID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		case http.MethodDelete:
			result, err := handlers.DeleteMyAccountHandler(w, r)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	mux.HandleFunc("/api/v1/users/me/export", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		userID := getUserID(r)
		result, err := handlers.ExportUserDataHandler(w, r, db, userID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/org/users", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.ListOrgUsersHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/org/invite", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.InviteOrgUserHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/users/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodDelete {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		targetUserID := extractIDFromPath(r.URL.Path, "/users/")
		result, err := handlers.DeactivateUserHandler(w, r, db, targetUserID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Karma integration routes
	mux.HandleFunc("/api/v1/karma/transaction", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.CreateKarmaTransactionHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/karma/payout", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.CreateKarmaPayoutHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/karma/tax-summary", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.GetKarmaTaxSummaryHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Vishwakarma integration routes
	mux.HandleFunc("/api/v1/vishwakarma/asset", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.CreateVishwakarmaAssetHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Compliance report route
	mux.HandleFunc("/api/v1/compliance/report", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.GetComplianceReportHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	// Sync key routes
	mux.HandleFunc("/api/v1/sync/key", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		orgID := getUserOrgID(r)
		result, err := handlers.GetSyncKeyHandler(w, r, db, orgID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/sync/rotate", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		result, err := handlers.RotateSyncKeyHandler(w, r, db)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/karma/sync", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		result, err := handlers.KarmaSyncHandler(w, r, db)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})

	mux.HandleFunc("/api/v1/vishwakarma/sync", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		result, err := handlers.VishwakarmaSyncHandler(w, r, db)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		JSONResponse(w, result)
	})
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

func extractIDFromPath(path, prefix string) string {
	idx := strings.Index(path, prefix)
	if idx == -1 {
		return ""
	}
	remainder := path[idx+len(prefix):]
	parts := strings.Split(remainder, "/")
	if len(parts) > 0 {
		return parts[0]
	}
	return ""
}

func getUserID(r *http.Request) string {
	// In a real implementation, this would extract user ID from auth middleware
	// For now, return a placeholder
	return "user_id"
}

func getUserEmail(r *http.Request) string {
	// In a real implementation, this would extract user email from auth middleware
	// For now, return a placeholder
	return "user@example.com"
}

func getUserOrgID(r *http.Request) string {
	// In a real implementation, this would extract org ID from context
	// For now, return a placeholder
	return "org_id"
}

func JSONResponse(w http.ResponseWriter, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	// In a real implementation, this would use json.NewEncoder(w).Encode(data)
}