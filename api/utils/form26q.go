package utils

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

// AnnexureAFields are the fields for Annexure A (payment-wise)
var AnnexureAFields = []string{
	"serialNo",
	"sectionCode",
	"natureOfPayment",
	"paymentBankAccount",
	"challanDate",
	"challanNo",
	"bsrCode",
	"tdsDepositedPaise",
}

// AnnexureBFields are the fields for Annexure B (deductee-wise)
var AnnexureBFields = []string{
	"serialNo",
	"sectionCode",
	"natureOfPayment",
	"deducteePan",
	"deducteeName",
	"amountPaidPaise",
	"tdsDeductedPaise",
	"tdsNotDepositedPaise",
}

// TDSRow represents a row from tds_tracking table
type TDSRow struct {
	CreatedAt       string
	SectionCode     string
	RecipientTan    string
	RecipientName   string
	AmountPaise     *int64
	Amount          *float64
	TdsAmountPaise  *int64
	TdsAmount       *float64
	TdsRate         *float64
	CertificateNo   string
	Notes           string
}

// DeducteeAccumulator accumulates data per deductee
type DeducteeAccumulator struct {
	DeducteePan          string
	DeducteeName         string
	AmountPaidPaise      int64
	TdsDeductedPaise     int64
	TdsNotDepositedPaise int64
	Entries              int
}

// ReceiptAccumulator accumulates data per receipt
type ReceiptAccumulator struct {
	ReceiptNo           string
	PaymentBankAccount  *string
	ChallanDate         *string
	BSRCode             *string
	TdsDepositedPaise   int64
	Entries             int
}

// SectionBucket accumulates data per section
type SectionBucket struct {
	AmountPaidPaise      int64
	TdsDeductedPaise     int64
	TdsNotDepositedPaise int64
	Entries              int
	Deductees            map[string]*DeducteeAccumulator
	Receipts             map[string]*ReceiptAccumulator
}

// AnnexureARow represents a row in Annexure A
type AnnexureARow struct {
	SerialNo           int
	SectionCode        string
	NatureOfPayment    string
	PaymentBankAccount *string
	ChallanDate        *string
	ChallanNo          *string
	BSRCode            *string
	TdsDepositedPaise  int64
}

// AnnexureBRow represents a row in Annexure B
type AnnexureBRow struct {
	SerialNo           int
	SectionCode        string
	NatureOfPayment    string
	DeducteePan        *string
	DeducteeName       string
	AmountPaidPaise    int64
	TdsDeductedPaise   int64
	TdsNotDepositedPaise int64
}

// Form26QTotals represents the totals for the 26Q statement
type Form26QTotals struct {
	AmountPaidPaise      int64
	TdsDeductedPaise     int64
	TdsNotDepositedPaise int64
	Entries              int
}

// Form26QPeriod represents the period for the 26Q statement
type Form26QPeriod struct {
	FY          string
	FYStartYear int
	Quarter     int
	StartDate   string
	EndDate     string
}

// Form26QDeductor represents the deductor information
type Form26QDeductor struct {
	Name *string
	PAN  *string
}

// Form26QStatement represents the complete 26Q statement
type Form26QStatement struct {
	Form          string
	StatementType string
	GeneratedAt   string
	Deductor      Form26QDeductor
	Period        Form26QPeriod
	Fields        map[string][]string
	AnnexureA     []AnnexureARow
	AnnexureB     []AnnexureBRow
	Totals        Form26QTotals
	Warnings      []string
}

// entryDate extracts the date from a created_at timestamp
func entryDate(row TDSRow) *string {
	if len(row.CreatedAt) >= 10 {
		date := row.CreatedAt[:10]
		return &date
	}
	return nil
}

// paiseOf gets paise value, falling back to rupee column for pre-paise rows
func paiseOf(row TDSRow, paiseKey string, rupeeKey string) int64 {
	var paise *int64
	var rupees *float64

	switch paiseKey {
	case "amount_paise":
		paise = row.AmountPaise
	case "tds_amount_paise":
		paise = row.TdsAmountPaise
	}

	switch rupeeKey {
	case "amount":
		rupees = row.Amount
	case "tds_amount":
		rupees = row.TdsAmount
	}

	if paise != nil {
		return *paise
	}

	if rupees != nil {
		return int64(math.Round(*rupees * 100))
	}

	return 0
}

// labelFor gets the label for a section code
func labelFor(sectionCode string) string {
	if rate, exists := TDSRates[sectionCode]; exists {
		return rate.Label
	}
	return TDSRates["other"].Label
}

// bucket creates an empty accumulator
func bucket() *SectionBucket {
	return &SectionBucket{
		Deductees: make(map[string]*DeducteeAccumulator),
		Receipts:  make(map[string]*ReceiptAccumulator),
	}
}

// duePaise calculates what was deductible on an entry
func duePaise(amountPaidPaise int64, ratePercent float64) int64 {
	return int64(math.Round(float64(amountPaidPaise) * ratePercent / 100))
}

// AccumulateForm26QRows buckets quarter-filtered rows per section
func AccumulateForm26QRows(rows []TDSRow, start, end string) (map[string]*SectionBucket, []string) {
	sections := make(map[string]*SectionBucket)
	warnings := []string{}
	noPan := make(map[string]bool)
	undated := 0

	for _, row := range rows {
		date := entryDate(row)
		if date == nil {
			undated++
			continue
		}
		if *date < start || *date > end {
			continue
		}

		sectionCode := row.SectionCode
		if sectionCode == "" {
			sectionCode = "other"
		}

		section, exists := sections[sectionCode]
		if !exists {
			section = bucket()
			sections[sectionCode] = section
		}

		pan := strings.ToUpper(strings.TrimSpace(row.RecipientTan))
		name := strings.TrimSpace(row.RecipientName)
		if pan == "" {
			if name == "" {
				name = "unnamed payee"
			}
			noPan[name] = true
		}

		amountPaidPaise := paiseOf(row, "amount_paise", "amount")
		tdsDeductedPaise := paiseOf(row, "tds_amount_paise", "tds_amount")

		ratePercent := 0.0
		if row.TdsRate != nil {
			ratePercent = *row.TdsRate
		} else if rate, exists := TDSRates[sectionCode]; exists {
			ratePercent = rate.Rate
		}

		tdsNotDepositedPaise := int64(math.Max(float64(duePaise(amountPaidPaise, ratePercent)-tdsDeductedPaise), 0))

		receiptNo := strings.TrimSpace(row.CertificateNo)
		receiptKey := receiptNo
		if receiptKey == "" {
			receiptKey = "(no receipt recorded)"
		}

		receipt, exists := section.Receipts[receiptKey]
		if !exists {
			receipt = &ReceiptAccumulator{ReceiptNo: receiptNo}
			section.Receipts[receiptKey] = receipt
		}
		receipt.TdsDepositedPaise += tdsDeductedPaise
		receipt.Entries++

		payee, exists := section.Deductees[pan]
		if !exists {
			payee = &DeducteeAccumulator{DeducteePan: pan, DeducteeName: name}
			section.Deductees[pan] = payee
		}
		if payee.DeducteeName == "" {
			payee.DeducteeName = name
		}
		payee.AmountPaidPaise += amountPaidPaise
		payee.TdsDeductedPaise += tdsDeductedPaise
		payee.TdsNotDepositedPaise += tdsNotDepositedPaise
		payee.Entries++

		section.AmountPaidPaise += amountPaidPaise
		section.TdsDeductedPaise += tdsDeductedPaise
		section.TdsNotDepositedPaise += tdsNotDepositedPaise
		section.Entries++

		if row.Notes != "" {
			warnings = append(warnings, fmt.Sprintf("%s %s: %s", sectionCode, pan, row.Notes))
		}
	}

	if undated > 0 {
		warnings = append(warnings, fmt.Sprintf("%d entr%s no creation date and could not be placed in a quarter.",
			undated, map[bool]string{true: "y has", false: "ies have"}[undated == 1]))
	}

	if len(noPan) > 0 {
		names := make([]string, 0, len(noPan))
		for name := range noPan {
			names = append(names, name)
		}
		warnings = append(warnings, fmt.Sprintf("No PAN/TAN recorded for %s. Form 26Q identifies deductees by PAN, so these entries will not match on the portal.",
			strings.Join(names, ", ")))
	}

	return sections, warnings
}

// EmitForm26QAnnexures flattens per-section buckets into sorted Annexure A/B rows + totals
func EmitForm26QAnnexures(sections map[string]*SectionBucket) ([]AnnexureARow, []AnnexureBRow, Form26QTotals) {
	annexureA := []AnnexureARow{}
	annexureB := []AnnexureBRow{}
	totals := Form26QTotals{}

	// Sort section codes
	sectionCodes := make([]string, 0, len(sections))
	for code := range sections {
		sectionCodes = append(sectionCodes, code)
	}
	sort.Strings(sectionCodes)

	for _, sectionCode := range sectionCodes {
		acc := sections[sectionCode]
		natureOfPayment := labelFor(sectionCode)

		totals.AmountPaidPaise += acc.AmountPaidPaise
		totals.TdsDeductedPaise += acc.TdsDeductedPaise
		totals.TdsNotDepositedPaise += acc.TdsNotDepositedPaise
		totals.Entries += acc.Entries

		// Annexure A - receipts
		receiptKeys := make([]string, 0, len(acc.Receipts))
		for key := range acc.Receipts {
			receiptKeys = append(receiptKeys, key)
		}
		sort.Strings(receiptKeys)

		serial := 0
		for _, receiptKey := range receiptKeys {
			receipt := acc.Receipts[receiptKey]
			serial++
			annexureA = append(annexureA, AnnexureARow{
				SerialNo:          serial,
				SectionCode:       sectionCode,
				NatureOfPayment:   natureOfPayment,
				PaymentBankAccount: receipt.PaymentBankAccount,
				ChallanDate:       receipt.ChallanDate,
				ChallanNo:         &receipt.ReceiptNo,
				BSRCode:           receipt.BSRCode,
				TdsDepositedPaise: receipt.TdsDepositedPaise,
			})
		}

		// Annexure B - deductees
		deducteePANs := make([]string, 0, len(acc.Deductees))
		for pan := range acc.Deductees {
			deducteePANs = append(deducteePANs, pan)
		}
		sort.Strings(deducteePANs)

		serial = 0
		for _, pan := range deducteePANs {
			payee := acc.Deductees[pan]
			serial++

			var panPtr *string
			if pan != "" {
				panPtr = &pan
			}

			annexureB = append(annexureB, AnnexureBRow{
				SerialNo:             serial,
				SectionCode:          sectionCode,
				NatureOfPayment:      natureOfPayment,
				DeducteePan:          panPtr,
				DeducteeName:         payee.DeducteeName,
				AmountPaidPaise:      payee.AmountPaidPaise,
				TdsDeductedPaise:     payee.TdsDeductedPaise,
				TdsNotDepositedPaise: payee.TdsNotDepositedPaise,
			})
		}
	}

	return annexureA, annexureB, totals
}

// BuildForm26Q builds the 26Q statement for one financial quarter
func BuildForm26Q(rows []TDSRow, fyStartYear, quarter int, deductor *Form26QDeductor) Form26QStatement {
	if deductor == nil {
		deductor = &Form26QDeductor{}
	}

	period := GetQuarterDates(quarter, fyStartYear)
	sections, warnings := AccumulateForm26QRows(rows, period.Start, period.End)

	// Add structural warnings
	warnings = append(warnings,
		"Annexure A is grouped on the certificate number you typed, not on a bank challan. "+
			"Challan date, BSR code and payment bank account are blank because Chitragupta "+
			"does not store challans. Fill these from your bank or TRC challan receipts before filing.")

	warnings = append(warnings,
		"Entries are placed in a quarter by the date the TDS record was created, not by the "+
			"date of the underlying payment. A deduction recorded after a quarter closes will "+
			"land in the wrong quarter — check entries dated near a quarter boundary.")

	annexureA, annexureB, totals := EmitForm26QAnnexures(sections)

	return Form26QStatement{
		Form:          "26Q",
		StatementType: "statement",
		GeneratedAt:   time.Now().Format(time.RFC3339),
		Deductor:      *deductor,
		Period: Form26QPeriod{
			FY:          FYLabel(fyStartYear),
			FYStartYear: fyStartYear,
			Quarter:     quarter,
			StartDate:   period.Start,
			EndDate:     period.End,
		},
		Fields: map[string][]string{
			"annexureA": AnnexureAFields,
			"annexureB": AnnexureBFields,
		},
		AnnexureA: annexureA,
		AnnexureB: annexureB,
		Totals:    totals,
		Warnings:  warnings,
	}
}

// csvCell quotes a cell for RFC 4180 CSV
func csvCell(value interface{}) string {
	if value == nil {
		return ""
	}

	s := fmt.Sprintf("%v", value)
	if strings.ContainsAny(s, `",`+"\n") {
		return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
	}
	return s
}

// csvRow creates a CSV row
func csvRow(cells ...interface{}) string {
	quoted := make([]string, len(cells))
	for i, cell := range cells {
		quoted[i] = csvCell(cell)
	}
	return strings.Join(quoted, ",")
}

// Form26QCsv generates CSV output for the 26Q statement
func Form26QCsv(statement Form26QStatement) string {
	lines := []string{
		csvRow("Form 26Q", statement.Period.FY, fmt.Sprintf("Q%d", statement.Period.Quarter),
			statement.Period.StartDate, statement.Period.EndDate),
		csvRow("Deductor PAN", derefString(statement.Deductor.PAN, "NOT RECORDED")),
		csvRow("Deductor Name", derefString(statement.Deductor.Name, "NOT RECORDED")),
		csvRow("Generated At", statement.GeneratedAt),
		"",
		csvRow("Annexure A — payment-wise"),
		csvRow("Section", "Nature", "Challan / Certificate No", "Payment Bank", "Challan Date", "BSR Code", "TDS Deposited (INR)"),
	}

	for _, r := range statement.AnnexureA {
		lines = append(lines, csvRow(r.SectionCode, r.NatureOfPayment,
			derefString(r.ChallanNo, ""), derefString(r.PaymentBankAccount, ""),
			derefString(r.ChallanDate, ""), derefString(r.BSRCode, ""),
			FormatPaise(r.TdsDepositedPaise)))
	}

	lines = append(lines, csvRow("Total", "", "", "", "", "", FormatPaise(statement.Totals.TdsDeductedPaise)))
	lines = append(lines, "", csvRow("Annexure B — deductee-wise"))
	lines = append(lines, csvRow("Section", "Nature", "Deductee PAN", "Deductee Name",
		"Amount Paid (INR)", "TDS Deducted (INR)", "TDS Not Deposited (INR)"))

	for _, r := range statement.AnnexureB {
		lines = append(lines, csvRow(r.SectionCode, r.NatureOfPayment,
			derefString(r.DeducteePan, ""), r.DeducteeName,
			FormatPaise(r.AmountPaidPaise), FormatPaise(r.TdsDeductedPaise),
			FormatPaise(r.TdsNotDepositedPaise)))
	}

	lines = append(lines, csvRow("Total", "", "", "",
		FormatPaise(statement.Totals.AmountPaidPaise),
		FormatPaise(statement.Totals.TdsDeductedPaise),
		FormatPaise(statement.Totals.TdsNotDepositedPaise)))

	if len(statement.Warnings) > 0 {
		lines = append(lines, "", csvRow("Warnings"))
		for _, w := range statement.Warnings {
			lines = append(lines, csvRow(w))
		}
	}

	lines = append(lines, "", csvRow("Statement only. This file is not filed with the TRC by Chitragupta."))

	return strings.Join(lines, "\n")
}

// derefString dereferences a string pointer or returns default
func derefString(s *string, defaultVal string) string {
	if s == nil {
		return defaultVal
	}
	return *s
}

// escapeHTML escapes HTML special characters
func escapeHTML(s string) string {
	replacer := strings.NewReplacer(
		"&", "&amp;",
		"<", "&lt;",
		">", "&gt;",
		`"`, "&quot;",
	)
	return replacer.Replace(s)
}

// Form26QHtml generates HTML output for the 26Q statement
func Form26QHtml(statement Form26QStatement) string {
	table := func(headers []string, rows [][]string) string {
		html := "<table><thead><tr>"
		for _, h := range headers {
			html += "<th>" + escapeHTML(h) + "</th>"
		}
		html += "</tr></thead><tbody>"

		if len(rows) == 0 {
			html += fmt.Sprintf(`<tr><td colspan="%d">No entries in this period.</td></tr>`, len(headers))
		} else {
			for _, r := range rows {
				html += "<tr>"
				for _, c := range r {
					html += "<td>" + escapeHTML(c) + "</td>"
				}
				html += "</tr>"
			}
		}

		html += "</tbody></table>"
		return html
	}

	annexureARows := make([][]string, len(statement.AnnexureA))
	for i, r := range statement.AnnexureA {
		annexureARows[i] = []string{
			fmt.Sprintf("%d", r.SerialNo),
			r.SectionCode,
			r.NatureOfPayment,
			derefString(r.ChallanNo, ""),
			derefString(r.PaymentBankAccount, ""),
			derefString(r.ChallanDate, ""),
			derefString(r.BSRCode, ""),
			FormatPaise(r.TdsDepositedPaise),
		}
	}

	annexureBRows := make([][]string, len(statement.AnnexureB))
	for i, r := range statement.AnnexureB {
		annexureBRows[i] = []string{
			fmt.Sprintf("%d", r.SerialNo),
			r.SectionCode,
			r.NatureOfPayment,
			derefString(r.DeducteePan, ""),
			r.DeducteeName,
			FormatPaise(r.AmountPaidPaise),
			FormatPaise(r.TdsDeductedPaise),
			FormatPaise(r.TdsNotDepositedPaise),
		}
	}

	warningsHTML := ""
	if len(statement.Warnings) > 0 {
		warningsHTML = "<ul>"
		for _, w := range statement.Warnings {
			warningsHTML += "<li>" + escapeHTML(w) + "</li>"
		}
		warningsHTML += "</ul>"
	}

	return fmt.Sprintf(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Form 26Q statement — %s Q%d</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; color: #111; }
  h1 { font-size: 1.25rem; margin: 0 0 .25rem; }
  .meta { font-size: .85rem; margin-bottom: 1.5rem; }
  h2 { font-size: 1rem; margin: 2rem 0 .5rem; }
  table { border-collapse: collapse; width: 100%%; font-size: .8rem; }
  th, td { border: 1px solid #999; padding: .35rem .5rem; text-align: left; }
  th { background: #f0f0f0; }
  td.num, th.num { text-align: right; }
  .note { font-size: .8rem; margin-top: 2rem; border-top: 1px solid #999; padding-top: .75rem; }
  @media print { .note { page-break-inside: avoid; } }
</style></head>
<body>
<h1>Form 26Q statement — Q%d, FY %s</h1>
<p class="meta">
  Deductor PAN: %s &middot;
  Period: %s to %s &middot;
  Generated %s
</p>
<h2>Annexure A — payment-wise</h2>
%s
<h2>Annexure B — deductee-wise</h2>
%s
<div class="note">
  <p><strong>Statement only.</strong> Chitragupta generated this statement; it has not been filed with the TRC.</p>
  %s
</div>
</body></html>`,
		escapeHTML(statement.Period.FY), statement.Period.Quarter,
		statement.Period.Quarter, escapeHTML(statement.Period.FY),
		escapeHTML(derefString(statement.Deductor.PAN, "NOT RECORDED")),
		statement.Period.StartDate, statement.Period.EndDate,
		escapeHTML(statement.GeneratedAt),
		table([]string{"#", "Section", "Nature", "Challan / Certificate No", "Payment Bank", "Challan Date", "BSR Code", "TDS deposited"}, annexureARows),
		table([]string{"#", "Section", "Nature", "Deductee PAN", "Deductee Name", "Amount paid", "TDS deducted", "TDS not deposited"}, annexureBRows),
		warningsHTML)
}