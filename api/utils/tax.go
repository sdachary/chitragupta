package utils

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var taxGstinRegex = regexp.MustCompile(`^(\d{2})[A-Z]{5}\d{4}[A-Z]\dZ[A-Z\d]$`)

// TDSRate represents a TDS rate configuration
type TDSRate struct {
	Label string
	Rate  float64
}

// TDSRates maps section codes to TDS rate configurations
var TDSRates = map[string]TDSRate{
	"194J":  {Label: "Professional Fees", Rate: 10},
	"194H":  {Label: "Commission / Brokerage", Rate: 5},
	"194C":  {Label: "Contract Payments", Rate: 2},
	"194I":  {Label: "Rent", Rate: 10},
	"194DA": {Label: "Life Insurance", Rate: 5},
	"other": {Label: "Other", Rate: 10},
}

// TDS_THRESHOLD_194J_PAISE is the threshold for s.194J (₹30,000 in paise)
const TDS_THRESHOLD_194J_PAISE = 3000000

// StateCodeFromGstin extracts the state code from a GSTIN
func StateCodeFromGstin(gstin string) *string {
	if gstin == "" {
		return nil
	}

	gstin = strings.ToUpper(strings.TrimSpace(gstin))
	matches := taxGstinRegex.FindStringSubmatch(gstin)
	if len(matches) < 2 {
		return nil
	}

	stateCode := matches[1]
	return &stateCode
}

// PANFromGstin extracts the PAN from a GSTIN
func PANFromGstin(gstin string) *string {
	if gstin == "" {
		return nil
	}

	gstin = strings.ToUpper(strings.TrimSpace(gstin))
	matches := taxGstinRegex.FindStringSubmatch(gstin)
	if len(matches) < 1 {
		return nil
	}

	// PAN is characters 3-12 (GSTIN minus state code)
	if len(gstin) >= 12 {
		pan := gstin[2:12]
		return &pan
	}

	return nil
}

// QuarterDates represents the start and end dates of a quarter
type QuarterDates struct {
	Start string
	End   string
}

// GetQuarterDates gets the date range for a quarter in a financial year
func GetQuarterDates(quarter, fyStartYear int) QuarterDates {
	y := fyStartYear

	quarters := map[int]QuarterDates{
		1: {Start: fmt.Sprintf("%d-04-01", y), End: fmt.Sprintf("%d-06-30", y)},
		2: {Start: fmt.Sprintf("%d-07-01", y), End: fmt.Sprintf("%d-09-30", y)},
		3: {Start: fmt.Sprintf("%d-10-01", y), End: fmt.Sprintf("%d-12-31", y)},
		4: {Start: fmt.Sprintf("%d-01-01", y+1), End: fmt.Sprintf("%d-03-31", y+1)},
	}

	if q, exists := quarters[quarter]; exists {
		return q
	}

	return quarters[1]
}

// FYLabel formats a financial year label (e.g., "2025-26")
func FYLabel(fyStartYear int) string {
	return fmt.Sprintf("%d-%s", fyStartYear, strconv.Itoa(fyStartYear+1)[2:])
}

// ResolveSupplyType determines if supply is intra-state or inter-state
func ResolveSupplyType(sellerState string, buyerGstin *string) string {
	if sellerState == "" {
		return "intra"
	}

	var buyerState *string
	if buyerGstin != nil {
		buyerState = StateCodeFromGstin(*buyerGstin)
	}

	if buyerState == nil {
		return "intra"
	}

	if sellerState == *buyerState {
		return "intra"
	}

	return "inter"
}

// TaxSplit represents a tax split into CGST, SGST, and IGST
type TaxSplit struct {
	CgstPaise     int64
	SgstPaise     int64
	IgstPaise     int64
	TotalTaxPaise int64
}

// TaxOnPaise calculates tax on a taxable value
func TaxOnPaise(taxablePaise int64, rate float64, supplyType string) TaxSplit {
	totalTaxPaise := int64(math.Round(float64(taxablePaise) * rate / 100))
	return TaxSplitOnKnownTax(totalTaxPaise, supplyType)
}

// TaxSplitOnKnownTax splits a known tax amount into CGST/SGST or IGST
func TaxSplitOnKnownTax(totalTaxPaise int64, supplyType string) TaxSplit {
	if supplyType == "inter" {
		return TaxSplit{
			CgstPaise:     0,
			SgstPaise:     0,
			IgstPaise:     totalTaxPaise,
			TotalTaxPaise: totalTaxPaise,
		}
	}

	cgstPaise := int64(math.Round(float64(totalTaxPaise) / 2))
	return TaxSplit{
		CgstPaise:     cgstPaise,
		SgstPaise:     totalTaxPaise - cgstPaise,
		IgstPaise:     0,
		TotalTaxPaise: totalTaxPaise,
	}
}

// InclusiveTaxSplit represents the result of splitting inclusive tax
type InclusiveTaxSplit struct {
	TaxablePaise   int64
	TotalTaxPaise int64
}

// SplitInclusiveTax splits a GST-inclusive gross amount into taxable value and tax
func SplitInclusiveTax(grossPaise int64, rate float64) InclusiveTaxSplit {
	taxablePaise := int64(math.Round(float64(grossPaise) / (1 + rate/100)))
	return InclusiveTaxSplit{
		TaxablePaise:   taxablePaise,
		TotalTaxPaise: grossPaise - taxablePaise,
	}
}

// FormatPaise formats paise as an Indian-locale amount with exactly two decimals
func FormatPaise(paise int64) string {
	rupees := float64(paise) / 100.0
	return fmt.Sprintf("%.2f", rupees)
}

// RoundOffToRupee rounds to a whole rupee, half away from zero, in integer arithmetic
func RoundOffToRupee(paise int64) int64 {
	return int64(math.Floor(float64(paise+50)/100)) * 100
}

// TDSCalculation represents a TDS calculation result
type TDSCalculation struct {
	Rate        float64
	AmountPaise int64
	SectionCode string
	Notes       []string
}

// CalculateTDSPaiseInput represents the input for TDS calculation
type CalculateTDSPaiseInput struct {
	TaxablePaise     int64
	SectionCode      string
	RatePercent      *float64
	FyTotalPaidPaise int64
	ApplyThreshold   bool
}

// CalculateTDSPaise calculates TDS amount
func CalculateTDSPaise(input CalculateTDSPaiseInput) TDSCalculation {
	config, exists := TDSRates[input.SectionCode]
	if !exists {
		config = TDSRates["other"]
	}

	rate := config.Rate
	if input.RatePercent != nil {
		rate = *input.RatePercent
	}

	notes := []string{}

	// Check s.194J threshold
	if input.SectionCode == "194J" && input.ApplyThreshold && input.FyTotalPaidPaise <= TDS_THRESHOLD_194J_PAISE {
		if input.RatePercent == nil {
			rate = 2
			notes = append(notes, "Reduced 2% rate applied: financial-year total is within the ₹30,000 threshold for 194J.")
		}
	}

	amountPaise := int64(math.Round(float64(input.TaxablePaise) * rate / 100))

	return TDSCalculation{
		Rate:        rate,
		AmountPaise: amountPaise,
		SectionCode: input.SectionCode,
		Notes:       notes,
	}
}

// GetCurrentFinancialYear returns the current financial year start year
func GetCurrentFinancialYear() int {
	now := time.Now()
	// Indian FY runs April 1 to March 31
	// If we're before April 1, we're in the previous FY
	if now.Month() < 4 {
		return now.Year() - 1
	}
	return now.Year()
}

// GetCurrentQuarter returns the current quarter (1-4)
func GetCurrentQuarter() int {
	month := int(time.Now().Month())
	switch {
	case month >= 4 && month <= 6:
		return 1
	case month >= 7 && month <= 9:
		return 2
	case month >= 10 && month <= 12:
		return 3
	default:
		return 4
	}
}