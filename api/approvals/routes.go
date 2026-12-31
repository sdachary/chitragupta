package approvals

import (
	"database/sql"
	"net/http"

	"chitragupta/api/approvals/handlers"
)

// RegisterApprovalRoutes registers all approval-related routes
func RegisterApprovalRoutes(mux *http.ServeMux, db *sql.DB) {
	registerSettlementScheduleRoutes(mux, db)
	registerApprovalWorkflowRoutes(mux, db)
	registerWebhookRetryRoutes(mux, db)
	registerWebhookEndpointRoutes(mux, db)
	registerScheduledReportRoutes(mux, db)
	registerCsvImportRoutes(mux, db)
	registerDeprecatedServiceRoutes(mux, db)
}

// registerSettlementScheduleRoutes registers settlement schedule routes
func registerSettlementScheduleRoutes(mux *http.ServeMux, db *sql.DB) {
	// Create settlement schedule
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/settlement-schedules") {
			orgID := extractOrgID(r.URL.Path)
			var input handlers.SettlementScheduleInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.CreateSettlementScheduleHandler(w, r, db, orgID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// List settlement schedules
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/settlement-schedules") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListSettlementSchedulesHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Update settlement schedule
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut && containsPath(r.URL.Path, "/settlement-schedules/") {
			_ = extractOrgID(r.URL.Path)
			scheduleID := extractIDFromPath(r.URL.Path, "/settlement-schedules/")
			var input handlers.SettlementScheduleInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.UpdateSettlementScheduleHandler(w, r, db, scheduleID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Delete settlement schedule
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete && containsPath(r.URL.Path, "/settlement-schedules/") {
			_ = extractOrgID(r.URL.Path)
			scheduleID := extractIDFromPath(r.URL.Path, "/settlement-schedules/")
			err := handlers.DeleteSettlementScheduleHandler(w, r, db, scheduleID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, map[string]interface{}{"success": true})
		}
	})

	// Run settlement
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/settlements/run") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.RunSettlementHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// registerApprovalWorkflowRoutes registers approval workflow routes
func registerApprovalWorkflowRoutes(mux *http.ServeMux, db *sql.DB) {
	// Create approval request
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/approval-requests") {
			orgID := extractOrgID(r.URL.Path)
			userID := getUserID(r)
			var input handlers.CreateApprovalRequestInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.CreateApprovalRequestHandler(w, r, db, orgID, userID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// List approval requests
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/approval-requests") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListApprovalRequestsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Approve approval request
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut && containsPath(r.URL.Path, "/approval-requests/") && hasSuffix(r.URL.Path, "/approve") {
			orgID := extractOrgID(r.URL.Path)
			requestID := extractIDFromPath(r.URL.Path, "/approval-requests/")
			userID := getUserID(r)
			var body map[string]interface{}
			decodeJSON(r.Body, &body)
			reviewNote, _ := body["review_note"].(string)
			result, err := handlers.ApproveApprovalRequestHandler(w, r, db, orgID, requestID, userID, reviewNote)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Reject approval request
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut && containsPath(r.URL.Path, "/approval-requests/") && hasSuffix(r.URL.Path, "/reject") {
			_ = extractOrgID(r.URL.Path)
			requestID := extractIDFromPath(r.URL.Path, "/approval-requests/")
			userID := getUserID(r)
			var body map[string]interface{}
			decodeJSON(r.Body, &body)
			reviewNote, _ := body["review_note"].(string)
			result, err := handlers.RejectApprovalRequestHandler(w, r, db, requestID, userID, reviewNote)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// registerWebhookRetryRoutes registers webhook retry routes
func registerWebhookRetryRoutes(mux *http.ServeMux, db *sql.DB) {
	// List webhook retries
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/webhook-retries") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListWebhookRetriesHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Retry webhook
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && containsPath(r.URL.Path, "/webhook-retries/") && hasSuffix(r.URL.Path, "/retry") {
			_ = extractOrgID(r.URL.Path)
			retryID := extractIDFromPath(r.URL.Path, "/webhook-retries/")
			result, err := handlers.RetryWebhookHandler(w, r, db, retryID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// registerWebhookEndpointRoutes registers webhook endpoint routes
func registerWebhookEndpointRoutes(mux *http.ServeMux, db *sql.DB) {
	// List webhook endpoints
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/webhooks") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListWebhookEndpointsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Create webhook endpoint
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/webhooks") {
			orgID := extractOrgID(r.URL.Path)
			var body map[string]interface{}
			decodeJSON(r.Body, &body)
			result, err := handlers.CreateWebhookEndpointHandler(w, r, db, orgID, body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Get webhook endpoint
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && containsPath(r.URL.Path, "/webhooks/") {
			orgID := extractOrgID(r.URL.Path)
			webhookID := extractIDFromPath(r.URL.Path, "/webhooks/")
			result, err := handlers.GetWebhookEndpointHandler(w, r, db, orgID, webhookID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Update webhook endpoint
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut && containsPath(r.URL.Path, "/webhooks/") {
			orgID := extractOrgID(r.URL.Path)
			webhookID := extractIDFromPath(r.URL.Path, "/webhooks/")
			var body map[string]interface{}
			decodeJSON(r.Body, &body)
			result, err := handlers.UpdateWebhookEndpointHandler(w, r, db, orgID, webhookID, body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Delete webhook endpoint
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete && containsPath(r.URL.Path, "/webhooks/") {
			orgID := extractOrgID(r.URL.Path)
			webhookID := extractIDFromPath(r.URL.Path, "/webhooks/")
			err := handlers.DeleteWebhookEndpointHandler(w, r, db, orgID, webhookID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, map[string]interface{}{"message": "Webhook deleted"})
		}
	})

	// Rotate webhook secret
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && containsPath(r.URL.Path, "/webhooks/") && hasSuffix(r.URL.Path, "/rotate-secret") {
			orgID := extractOrgID(r.URL.Path)
			webhookID := extractIDFromPath(r.URL.Path, "/webhooks/")
			result, err := handlers.RotateWebhookSecretHandler(w, r, db, orgID, webhookID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// List webhook deliveries
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && containsPath(r.URL.Path, "/webhooks/") && hasSuffix(r.URL.Path, "/deliveries") {
			orgID := extractOrgID(r.URL.Path)
			webhookID := extractIDFromPath(r.URL.Path, "/webhooks/")
			result, err := handlers.ListWebhookDeliveriesHandler(w, r, db, orgID, webhookID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// registerScheduledReportRoutes registers scheduled report routes
func registerScheduledReportRoutes(mux *http.ServeMux, db *sql.DB) {
	// List scheduled reports
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/scheduled-reports") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListScheduledReportsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Create scheduled report
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/scheduled-reports") {
			orgID := extractOrgID(r.URL.Path)
			var input handlers.ScheduledReportInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.CreateScheduledReportHandler(w, r, db, orgID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Update scheduled report
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut && containsPath(r.URL.Path, "/scheduled-reports/") {
			orgID := extractOrgID(r.URL.Path)
			reportID := extractIDFromPath(r.URL.Path, "/scheduled-reports/")
			var input handlers.ScheduledReportInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.UpdateScheduledReportHandler(w, r, db, orgID, reportID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Delete scheduled report
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete && containsPath(r.URL.Path, "/scheduled-reports/") {
			orgID := extractOrgID(r.URL.Path)
			reportID := extractIDFromPath(r.URL.Path, "/scheduled-reports/")
			result, err := handlers.DeleteScheduledReportHandler(w, r, db, orgID, reportID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// List report history
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/report-history") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListReportHistoryHandler(w, r, db, orgID, "")
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// List report history for specific report
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && containsPath(r.URL.Path, "/scheduled-reports/") && hasSuffix(r.URL.Path, "/history") {
			orgID := extractOrgID(r.URL.Path)
			reportID := extractIDFromPath(r.URL.Path, "/scheduled-reports/")
			result, err := handlers.ListReportHistoryHandler(w, r, db, orgID, reportID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// registerCsvImportRoutes registers CSV import routes
func registerCsvImportRoutes(mux *http.ServeMux, db *sql.DB) {
	// List CSV imports
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/csv-imports") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListCsvImportsHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Create CSV import
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/csv-imports") {
			orgID := extractOrgID(r.URL.Path)
			userID := getUserID(r)
			var input handlers.CreateCsvImportInput
			if err := decodeJSON(r.Body, &input); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			result, err := handlers.CreateCsvImportHandler(w, r, db, orgID, userID, input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Get CSV import
	mux.HandleFunc("/api/v1/organizations/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && containsPath(r.URL.Path, "/csv-imports/") {
			orgID := extractOrgID(r.URL.Path)
			importID := extractIDFromPath(r.URL.Path, "/csv-imports/")
			result, err := handlers.GetCsvImportHandler(w, r, db, orgID, importID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})
}

// registerDeprecatedServiceRoutes registers deprecated service routes
func registerDeprecatedServiceRoutes(mux *http.ServeMux, db *sql.DB) {
	// List deprecated services
	mux.HandleFunc("/api/businesses/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && hasSuffix(r.URL.Path, "/services") {
			orgID := extractOrgID(r.URL.Path)
			result, err := handlers.ListDeprecatedServicesHandler(w, r, db, orgID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Create deprecated service
	mux.HandleFunc("/api/businesses/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && hasSuffix(r.URL.Path, "/services") {
			orgID := extractOrgID(r.URL.Path)
			var body map[string]interface{}
			decodeJSON(r.Body, &body)
			result, err := handlers.CreateDeprecatedServiceHandler(w, r, db, orgID, body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, result)
		}
	})

	// Delete deprecated service
	mux.HandleFunc("/api/businesses/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete && containsPath(r.URL.Path, "/services/") {
			serviceID := extractIDFromPath(r.URL.Path, "/services/")
			err := handlers.DeleteDeprecatedServiceHandler(w, r, db, serviceID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			JSONResponse(w, map[string]interface{}{"success": true})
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

func extractIDFromPath(path, prefix string) string {
	// Extract ID from path after prefix
	idx := indexOf(path, prefix)
	if idx == -1 {
		return ""
	}
	remainder := path[idx+len(prefix):]
	parts := splitPath(remainder)
	if len(parts) > 0 {
		return parts[0]
	}
	return ""
}

func hasSuffix(path, suffix string) bool {
	return len(path) >= len(suffix) && path[len(path)-len(suffix):] == suffix
}

func containsPath(path, substr string) bool {
	return indexOf(path, substr) != -1
}

func indexOf(s, substr string) int {
	for i := 0; i <= len(s)-len(substr); i++ {
		if s[i:i+len(substr)] == substr {
			return i
		}
	}
	return -1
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