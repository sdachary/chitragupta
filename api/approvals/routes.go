package approvals

import (
	"database/sql"
	"encoding/json"
	"net/http"

	"chitragupta/api/approvals/handlers"
	"chitragupta/api/middleware"
)

// RegisterApprovalRoutes registers all approval-related routes with unique
// method+path patterns (Go 1.22+ ServeMux).
func RegisterApprovalRoutes(mux *http.ServeMux, db *sql.DB) {
	type routeFn func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string)
	handle := func(method, pattern string, fn routeFn) {
		mux.HandleFunc(method+" "+pattern, func(w http.ResponseWriter, r *http.Request) {
			orgID := r.PathValue("org_id")
			if orgID == "" {
				orgID = r.PathValue("businessId")
			}
			fn(w, r, db, orgID)
		})
	}
	respond := func(w http.ResponseWriter, v interface{}) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(v)
	}
	fail := func(w http.ResponseWriter, err error, status ...int) {
		code := http.StatusInternalServerError
		if len(status) > 0 {
			code = status[0]
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"error": err.Error()})
	}
	decode := func(r *http.Request, v interface{}) bool {
		if r.Body == nil {
			return true
		}
		if err := json.NewDecoder(r.Body).Decode(v); err != nil {
			return false
		}
		return true
	}
	userID := func(r *http.Request) string { return middleware.GetUser(r.Context()).UserID }

	// Settlement schedules
	handle("POST", "/api/v1/organizations/{org_id}/settlement-schedules", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var input handlers.SettlementScheduleInput
		if !decode(r, &input) {
			fail(w, errBadRequest, http.StatusBadRequest)
			return
		}
		result, err := handlers.CreateSettlementScheduleHandler(w, r, db, orgID, input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/settlement-schedules", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListSettlementSchedulesHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("PUT", "/api/v1/organizations/{org_id}/settlement-schedules/{scheduleId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, _ string) {
		var input handlers.SettlementScheduleInput
		if !decode(r, &input) {
			fail(w, errBadRequest, http.StatusBadRequest)
			return
		}
		result, err := handlers.UpdateSettlementScheduleHandler(w, r, db, r.PathValue("scheduleId"), input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("DELETE", "/api/v1/organizations/{org_id}/settlement-schedules/{scheduleId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, _ string) {
		if err := handlers.DeleteSettlementScheduleHandler(w, r, db, r.PathValue("scheduleId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})
	handle("POST", "/api/v1/organizations/{org_id}/settlements/run", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.RunSettlementHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Approval workflow
	handle("POST", "/api/v1/organizations/{org_id}/approval-requests", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var input handlers.CreateApprovalRequestInput
		if !decode(r, &input) {
			fail(w, errBadRequest, http.StatusBadRequest)
			return
		}
		result, err := handlers.CreateApprovalRequestHandler(w, r, db, orgID, userID(r), input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/approval-requests", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListApprovalRequestsHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("PUT", "/api/v1/organizations/{org_id}/approval-requests/{requestId}/approve", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var body map[string]interface{}
		decode(r, &body)
		reviewNote, _ := body["review_note"].(string)
		result, err := handlers.ApproveApprovalRequestHandler(w, r, db, orgID, r.PathValue("requestId"), userID(r), reviewNote)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("PUT", "/api/v1/organizations/{org_id}/approval-requests/{requestId}/reject", func(w http.ResponseWriter, r *http.Request, db *sql.DB, _ string) {
		var body map[string]interface{}
		decode(r, &body)
		reviewNote, _ := body["review_note"].(string)
		result, err := handlers.RejectApprovalRequestHandler(w, r, db, r.PathValue("requestId"), userID(r), reviewNote)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Webhook retries
	handle("GET", "/api/v1/organizations/{org_id}/webhook-retries", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListWebhookRetriesHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("POST", "/api/v1/organizations/{org_id}/webhook-retries/{retryId}/retry", func(w http.ResponseWriter, r *http.Request, db *sql.DB, _ string) {
		result, err := handlers.RetryWebhookHandler(w, r, db, r.PathValue("retryId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Webhook endpoints
	handle("GET", "/api/v1/organizations/{org_id}/webhooks", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListWebhookEndpointsHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("POST", "/api/v1/organizations/{org_id}/webhooks", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var body map[string]interface{}
		decode(r, &body)
		result, err := handlers.CreateWebhookEndpointHandler(w, r, db, orgID, body)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/webhooks/{webhookId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.GetWebhookEndpointHandler(w, r, db, orgID, r.PathValue("webhookId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("PUT", "/api/v1/organizations/{org_id}/webhooks/{webhookId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var body map[string]interface{}
		decode(r, &body)
		result, err := handlers.UpdateWebhookEndpointHandler(w, r, db, orgID, r.PathValue("webhookId"), body)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("DELETE", "/api/v1/organizations/{org_id}/webhooks/{webhookId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		if err := handlers.DeleteWebhookEndpointHandler(w, r, db, orgID, r.PathValue("webhookId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"message": "Webhook deleted"})
	})
	handle("POST", "/api/v1/organizations/{org_id}/webhooks/{webhookId}/rotate-secret", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.RotateWebhookSecretHandler(w, r, db, orgID, r.PathValue("webhookId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/webhooks/{webhookId}/deliveries", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListWebhookDeliveriesHandler(w, r, db, orgID, r.PathValue("webhookId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Scheduled reports
	handle("GET", "/api/v1/organizations/{org_id}/scheduled-reports", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListScheduledReportsHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("POST", "/api/v1/organizations/{org_id}/scheduled-reports", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var input handlers.ScheduledReportInput
		if !decode(r, &input) {
			fail(w, errBadRequest, http.StatusBadRequest)
			return
		}
		result, err := handlers.CreateScheduledReportHandler(w, r, db, orgID, input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("PUT", "/api/v1/organizations/{org_id}/scheduled-reports/{reportId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var input handlers.ScheduledReportInput
		if !decode(r, &input) {
			fail(w, errBadRequest, http.StatusBadRequest)
			return
		}
		result, err := handlers.UpdateScheduledReportHandler(w, r, db, orgID, r.PathValue("reportId"), input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("DELETE", "/api/v1/organizations/{org_id}/scheduled-reports/{reportId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.DeleteScheduledReportHandler(w, r, db, orgID, r.PathValue("reportId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/report-history", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListReportHistoryHandler(w, r, db, orgID, "")
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/scheduled-reports/{reportId}/history", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListReportHistoryHandler(w, r, db, orgID, r.PathValue("reportId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// CSV imports
	handle("GET", "/api/v1/organizations/{org_id}/csv-imports", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListCsvImportsHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("POST", "/api/v1/organizations/{org_id}/csv-imports", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var input handlers.CreateCsvImportInput
		if !decode(r, &input) {
			fail(w, errBadRequest, http.StatusBadRequest)
			return
		}
		result, err := handlers.CreateCsvImportHandler(w, r, db, orgID, userID(r), input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("GET", "/api/v1/organizations/{org_id}/csv-imports/{importId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.GetCsvImportHandler(w, r, db, orgID, r.PathValue("importId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Deprecated business services
	handle("GET", "/api/businesses/{businessId}/services", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		result, err := handlers.ListDeprecatedServicesHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("POST", "/api/businesses/{businessId}/services", func(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
		var body map[string]interface{}
		decode(r, &body)
		result, err := handlers.CreateDeprecatedServiceHandler(w, r, db, orgID, body)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	handle("DELETE", "/api/businesses/{businessId}/services/{serviceId}", func(w http.ResponseWriter, r *http.Request, db *sql.DB, _ string) {
		if err := handlers.DeleteDeprecatedServiceHandler(w, r, db, r.PathValue("serviceId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})
}

var errBadRequest = errInvalidBody{}

type errInvalidBody struct{}

func (errInvalidBody) Error() string { return "Invalid JSON body" }
