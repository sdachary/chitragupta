package handlers

import (
	"database/sql"
	"math"
	"net/http"
	"strings"

	"chitragupta/api/utils"
)

// tdsInput is the input for creating a TDS entry.
type tdsInput struct {
	TransactionID string  `json:"transaction_id"`
	RecipientName string  `json:"recipient_name"`
	RecipientTan  string  `json:"recipient_tan"`
	Amount        float64 `json:"amount"`
	TdsRate       *float64 `json:"tds_rate"`
	CertificateNo string  `json:"certificate_no"`
	FilingPeriod  string  `json:"filing_period"`
	SectionCode   string  `json:"section_code"`
}

// CreateTdsEntryHandler creates a TDS tracking entry.
func CreateTdsEntryHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	var body tdsInput
	decodeJSON(r, &body)

	if body.RecipientName == "" {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: "Recipient name required"})
		return
	}
	if body.Amount <= 0 {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: "Amount must be positive"})
		return
	}
	if body.SectionCode == "" {
		body.SectionCode = "other"
	}

	// The 194J threshold is annual and aggregate per payee, so it needs the
	// running total for this recipient in this financial year.
	fyTotalPaidPaise := int64(0)
	if body.SectionCode == "194J" && body.RecipientTan != "" {
		rows, err := db.Query(`
			SELECT amount_paise, filing_period
			FROM tds_tracking
			WHERE workspace_id = $1 AND recipient_tan = $2
		`, orgID, body.RecipientTan)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var amountPaise sql.NullInt64
				var filingPeriod sql.NullString
				if err := rows.Scan(&amountPaise, &filingPeriod); err != nil {
					continue
				}
				if body.FilingPeriod == "" || (filingPeriod.Valid && filingPeriod.String == body.FilingPeriod) {
					fyTotalPaidPaise += amountPaise.Int64
				}
			}
		}
	}

	// `amount` is the GST-exclusive value of the supply, per s.2(7).
	taxablePaise := int64(math.Round(body.Amount * 100))
	calc := utils.CalculateTDSPaise(utils.CalculateTDSPaiseInput{
		TaxablePaise:     taxablePaise,
		SectionCode:      body.SectionCode,
		RatePercent:      body.TdsRate,
		FyTotalPaidPaise: fyTotalPaidPaise + taxablePaise,
	})
	tdsAmountPaise := calc.AmountPaise
	tdsAmount := float64(tdsAmountPaise) / 100

	var id string
	err := db.QueryRow(`
		INSERT INTO tds_tracking (
			workspace_id, transaction_id, recipient_name, recipient_tan,
			amount, tds_rate, tds_amount, amount_paise, tds_amount_paise,
			certificate_no, filing_period, section_code, notes
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		RETURNING id
	`, orgID, body.TransactionID, body.RecipientName, body.RecipientTan,
		body.Amount, calc.Rate, tdsAmount, taxablePaise, tdsAmountPaise,
		nullString(body.CertificateNo), nullString(body.FilingPeriod), body.SectionCode,
		notesOrNull(calc.Notes)).Scan(&id)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	audit(db, orgID, userID, "create", "tds_entry", id, nil)

	utils.SuccessResponse(w, map[string]interface{}{"tdsEntry": map[string]interface{}{"id": id}}, 201)
}

// GetTdsEntriesHandler returns the TDS tracking entries for an organization.
func GetTdsEntriesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	rows, err := db.Query(`
		SELECT id, transaction_id, recipient_name, recipient_tan, amount,
		       tds_rate, tds_amount, amount_paise, tds_amount_paise,
		       certificate_no, filing_period, section_code, notes, created_at
		FROM tds_tracking
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	entries := []map[string]interface{}{}
	var totalTds float64
	for rows.Next() {
		var id, recipientName, sectionCode string
		var transactionID, recipientTan, certificateNo, filingPeriod, notes sql.NullString
		var amount, tdsRate, tdsAmount sql.NullFloat64
		var amountPaise, tdsAmountPaise sql.NullInt64
		var createdAt sql.NullString

		if err := rows.Scan(&id, &transactionID, &recipientName, &recipientTan, &amount,
			&tdsRate, &tdsAmount, &amountPaise, &tdsAmountPaise,
			&certificateNo, &filingPeriod, &sectionCode, &notes, &createdAt); err != nil {
			continue
		}

		e := map[string]interface{}{
			"id": id, "recipient_name": recipientName, "section_code": sectionCode,
		}
		if transactionID.Valid {
			e["transaction_id"] = transactionID.String
		}
		if recipientTan.Valid {
			e["recipient_tan"] = recipientTan.String
		}
		if amount.Valid {
			e["amount"] = amount.Float64
		}
		if tdsRate.Valid {
			e["tds_rate"] = tdsRate.Float64
		}
		if tdsAmount.Valid {
			e["tds_amount"] = tdsAmount.Float64
			totalTds += tdsAmount.Float64
		}
		if amountPaise.Valid {
			e["amount_paise"] = amountPaise.Int64
		}
		if tdsAmountPaise.Valid {
			e["tds_amount_paise"] = tdsAmountPaise.Int64
		}
		if certificateNo.Valid {
			e["certificate_no"] = certificateNo.String
		}
		if filingPeriod.Valid {
			e["filing_period"] = filingPeriod.String
		}
		if notes.Valid {
			e["notes"] = notes.String
		}
		if createdAt.Valid {
			e["created_at"] = createdAt.String
		}
		entries = append(entries, e)
	}

	utils.SuccessResponse(w, map[string]interface{}{
		"tdsEntries": entries,
		"totalTds":   math.Round(totalTds*100) / 100,
	})
}

func nullString(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}

func notesOrNull(notes []string) interface{} {
	if len(notes) == 0 {
		return nil
	}
	return strings.Join(notes, " ")
}