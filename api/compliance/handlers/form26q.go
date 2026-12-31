package handlers

import (
	"database/sql"
	"net/http"
	"strconv"
	"time"

	"chitragupta/api/utils"
)

// currentFyStartYear returns the FY start year for "now": on or after 1 April
// the current year has begun.
func currentFyStartYear() int {
	now := time.Now()
	if now.Month() >= 4 {
		return now.Year()
	}
	return now.Year() - 1
}

// GetForm26QHandler generates the quarterly 26Q statement for the organization.
// This does NOT file anything with the TRC — that needs a portal login and a
// Digital Signature Certificate, which is out of scope.
func GetForm26QHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, orgName string) {
	fyStartYear := currentFyStartYear()
	if v := r.URL.Query().Get("fy"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			fyStartYear = n
		}
	}
	quarter := 1
	if v := r.URL.Query().Get("quarter"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			quarter = n
		}
	}

	if fyStartYear < 2017 || fyStartYear > 2100 {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "fy must be a four-digit financial-year start year, e.g. fy=2025"})
		return
	}
	if quarter < 1 || quarter > 4 {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "quarter must be 1 (Apr-Jun), 2 (Jul-Sep), 3 (Oct-Dec) or 4 (Jan-Mar)"})
		return
	}

	period := utils.GetQuarterDates(quarter, fyStartYear)

	// Tenant isolation: every read is scoped to the organization in the request
	// context. A missing workspace filter here leaks one workspace's TDS data
	// into another business's compliance statement.
	rows, err := db.Query(`
		SELECT section_code, recipient_name, recipient_tan, amount, amount_paise,
		       tds_rate, tds_amount, tds_amount_paise, certificate_no, notes, created_at
		FROM tds_tracking
		WHERE workspace_id = $1 AND created_at >= $2 AND created_at <= $3
	`, orgID, period.Start, period.End+"T23:59:59.999Z")
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	var tdsRows []utils.TDSRow
	for rows.Next() {
		var sectionCode, recipientName, recipientTan, certificateNo, notes, createdAt sql.NullString
		var amount, tdsAmount, tdsRate sql.NullFloat64
		var amountPaise, tdsAmountPaise sql.NullInt64

		if err := rows.Scan(&sectionCode, &recipientName, &recipientTan, &amount, &amountPaise,
			&tdsRate, &tdsAmount, &tdsAmountPaise, &certificateNo, &notes, &createdAt); err != nil {
			continue
		}

		row := utils.TDSRow{
			SectionCode:   sectionCode.String,
			RecipientName: recipientName.String,
			RecipientTan:  recipientTan.String,
			CertificateNo: certificateNo.String,
			Notes:         notes.String,
			CreatedAt:     createdAt.String,
		}
		if amount.Valid {
			v := amount.Float64
			row.Amount = &v
		}
		if amountPaise.Valid {
			v := amountPaise.Int64
			row.AmountPaise = &v
		}
		if tdsRate.Valid {
			v := tdsRate.Float64
			row.TdsRate = &v
		}
		if tdsAmount.Valid {
			v := tdsAmount.Float64
			row.TdsAmount = &v
		}
		if tdsAmountPaise.Valid {
			v := tdsAmountPaise.Int64
			row.TdsAmountPaise = &v
		}
		tdsRows = append(tdsRows, row)
	}

	// Deductor details.
	var gstin, businessName sql.NullString
	db.QueryRow(`
		SELECT gstin, business_name
		FROM workspace_gst_config
		WHERE workspace_id = $1
	`, orgID).Scan(&gstin, &businessName)

	deductorName := orgName
	if businessName.Valid && businessName.String != "" {
		deductorName = businessName.String
	}
	var deductorPAN *string
	if gstin.Valid && gstin.String != "" {
		deductorPAN = utils.PANFromGstin(gstin.String)
	}

	statement := utils.BuildForm26Q(tdsRows, fyStartYear, quarter, &utils.Form26QDeductor{
		Name: derefPtr(deductorName),
		PAN:  deductorPAN,
	})

	format := r.URL.Query().Get("format")
	if format == "" {
		format = "json"
	}
	filename := "Form26Q-" + statement.Period.FY + "-Q" + strconv.Itoa(quarter)

	switch format {
	case "csv":
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`.csv"`)
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(utils.Form26QCsv(statement)))
		return
	case "print":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(utils.Form26QHtml(statement)))
		return
	default:
		utils.SuccessResponse(w, statement)
	}
}

func derefPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}