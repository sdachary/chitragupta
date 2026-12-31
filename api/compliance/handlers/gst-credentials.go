package handlers

import (
	"database/sql"
	"net/http"
	"regexp"
	"strings"
	"time"

	"chitragupta/api/utils"
)

// gstinPattern: a GSTIN is 15 characters: 2 digits of state, 5 letters, 4 digits,
// 1 letter, 1 digit, Z, and one more character.
var gstinPattern = regexp.MustCompile(`^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$`)

// credentialInput is the portal's app key and password.
type credentialInput struct {
	AppKey   string `json:"app_key"`
	Password string `json:"password"`
}

func validateGSTINParam(gstin string) (string, error) {
	g := strings.ToUpper(strings.TrimSpace(gstin))
	if !gstinPattern.MatchString(g) {
		return "", &utils.APIError{Code: "VALIDATION_FAILED", Message: "A GSTIN is 15 characters, like 29ABCDE1234F1Z5."}
	}
	return g, nil
}

// audit inserts an audit row (best-effort).
func audit(db *sql.DB, orgID, userID, action, entityType string, entityID interface{}, newValues interface{}) {
	db.Exec(`
		INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, entity_id, new_values)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, orgID, userID, action, entityType, entityID, newValues)
}

// ListGstCredentialsHandler returns the shop's credentials: which GSTINs have
// one, and when it was last changed. Metadata only — secrets are never sent back.
func ListGstCredentialsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	rows, err := db.Query(`
		SELECT gstin, updated_at
		FROM workspace_gst_credentials
		WHERE workspace_id = $1
		ORDER BY gstin
	`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	type credMeta struct {
		Gstin         string  `json:"gstin"`
		UpdatedAt     *string `json:"updated_at"`
		HasCredentials bool   `json:"has_credentials"`
	}

	creds := []credMeta{}
	for rows.Next() {
		var gstin string
		var updatedAt sql.NullString
		if err := rows.Scan(&gstin, &updatedAt); err != nil {
			continue
		}
		m := credMeta{Gstin: gstin, HasCredentials: true}
		if updatedAt.Valid {
			m.UpdatedAt = &updatedAt.String
		}
		creds = append(creds, m)
	}

	utils.SuccessResponse(w, map[string]interface{}{"credentials": creds})
}

// PutGstCredentialHandler stores or rotates the credential of one GSTIN.
func PutGstCredentialHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, gstinParam string) {
	gstin, err := validateGSTINParam(gstinParam)
	if err != nil {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: err.Error()})
		return
	}

	var raw map[string]interface{}
	decodeJSON(r, &raw)

	// The signing certificate is never stored (the owner's call). Saying so is
	// better than quietly dropping it.
	if raw != nil {
		if _, hasCert := raw["certificate"]; hasCert {
			utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{
				Message: "The signing certificate is never stored. Paste it with the filing instead - it is used for that call and written nowhere.",
			})
			return
		}
	}

	var body credentialInput
	decodeJSON(r, &body)

	if len(strings.TrimSpace(body.AppKey)) < 4 || len(body.AppKey) > 256 {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: "app_key must be 4-256 characters"})
		return
	}
	if len(body.Password) < 1 || len(body.Password) > 256 {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: "password must be 1-256 characters"})
		return
	}

	// Encrypted before they touch the database.
	appKeyEnc, err := utils.EncryptSecret(body.AppKey)
	if err != nil {
		if strings.HasPrefix(err.Error(), "CONFIG_ERROR:") {
			utils.ErrorResponse(w, "CONFIG_ERROR", utils.ErrorDetails{Message: err.Error(), Status: 503})
		} else {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		}
		return
	}
	passwordEnc, err := utils.EncryptSecret(body.Password)
	if err != nil {
		utils.ErrorResponse(w, "CONFIG_ERROR", utils.ErrorDetails{Message: err.Error(), Status: 503})
		return
	}

	now := time.Now().UTC().Format(time.RFC3339)

	var outGstin string
	var outUpdatedAt sql.NullString
	err = db.QueryRow(`
		INSERT INTO workspace_gst_credentials (workspace_id, gstin, app_key_enc, password_enc, updated_at)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (workspace_id, gstin)
		DO UPDATE SET app_key_enc = EXCLUDED.app_key_enc, password_enc = EXCLUDED.password_enc, updated_at = EXCLUDED.updated_at
		RETURNING gstin, updated_at
	`, orgID, gstin, appKeyEnc, passwordEnc, now).Scan(&outGstin, &outUpdatedAt)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	// The audit says that a credential changed, never what it is.
	audit(db, orgID, userID, "upsert", "gst_credentials", nil, map[string]interface{}{"gstin": gstin})

	cred := map[string]interface{}{"gstin": outGstin, "has_credentials": true}
	if outUpdatedAt.Valid {
		cred["updated_at"] = outUpdatedAt.String
	}

	utils.SuccessResponse(w, map[string]interface{}{
		"credential": cred,
		"message":    "The portal credentials are stored. They are encrypted, and they are never sent back.",
	})
}

// DeleteGstCredentialHandler revokes the credential of one GSTIN.
func DeleteGstCredentialHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, gstinParam string) {
	gstin, err := validateGSTINParam(gstinParam)
	if err != nil {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: err.Error()})
		return
	}

	_, err = db.Exec(`
		DELETE FROM workspace_gst_credentials
		WHERE workspace_id = $1 AND gstin = $2
	`, orgID, gstin)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	audit(db, orgID, userID, "delete", "gst_credentials", nil, map[string]interface{}{"gstin": gstin})

	utils.SuccessResponse(w, map[string]interface{}{"revoked": true, "gstin": gstin})
}