package utils

import (
	"database/sql"
)

// SellerConfig represents seller configuration
type SellerConfig struct {
	LegalName     string  `json:"legal_name"`
	Gstin         *string `json:"gstin,omitempty"`
	StateCode     string  `json:"state_code"`
	TaxMode       string  `json:"tax_mode"`
	SacCode       string  `json:"sac_code"`
	InvoicePrefix string  `json:"invoice_prefix"`
	Address       *string `json:"address,omitempty"`
	Email         *string `json:"email,omitempty"`
}

// DefaultSeller is the default seller configuration
var DefaultSeller = SellerConfig{
	LegalName:     "Vayalabs",
	Gstin:         nil,
	StateCode:     "21", // Odisha
	TaxMode:       "none",
	SacCode:       "998314",
	InvoicePrefix: "VAY",
	Address:       nil,
	Email:         nil,
}

// InvoiceTotals represents the tax breakdown for an invoice
type InvoiceTotals struct {
	TaxMode        string `json:"tax_mode"`
	InvoiceType    string `json:"invoice_type"`
	GrossPaise     int64  `json:"gross_paise"`
	TaxablePaise   int64  `json:"taxable_paise"`
	CgstPaise      int64  `json:"cgst_paise"`
	SgstPaise      int64  `json:"sgst_paise"`
	IgstPaise      int64  `json:"igst_paise"`
	TotalTaxPaise  int64  `json:"total_tax_paise"`
	SupplyType     string `json:"supply_type"`
	PlaceOfSupply  string `json:"place_of_supply"`
}

// GetSellerConfig gets seller configuration from database
func GetSellerConfig(db *sql.DB) (SellerConfig, error) {
	var seller SellerConfig
	var gstin, address, email sql.NullString

	err := db.QueryRow(`
		SELECT legal_name, gstin, state_code, tax_mode, sac_code,
		       invoice_prefix, address, email
		FROM seller_config
		LIMIT 1
	`).Scan(&seller.LegalName, &gstin, &seller.StateCode, &seller.TaxMode,
		&seller.SacCode, &seller.InvoicePrefix, &address, &email)

	if err != nil {
		// DB unreachable or no row - return default
		return DefaultSeller, nil
	}

	if gstin.Valid {
		seller.Gstin = &gstin.String
	}
	if address.Valid {
		seller.Address = &address.String
	}
	if email.Valid {
		seller.Email = &email.String
	}

	return seller, nil
}

// ComputeSubscriptionInvoiceTotals computes the tax breakdown for a subscription invoice
func ComputeSubscriptionInvoiceTotals(seller *SellerConfig, buyerGstin *string, grossPaise int64, rate ...float64) InvoiceTotals {
	// Use default seller if not provided
	s := DefaultSeller
	if seller != nil {
		s = *seller
	}

	// Default rate is 18%
	taxRate := 18.0
	if len(rate) > 0 && rate[0] > 0 {
		taxRate = rate[0]
	}

	// If tax mode is not inclusive, return Bill of Supply
	if s.TaxMode != "inclusive" {
		return InvoiceTotals{
			TaxMode:       "none",
			InvoiceType:   "bill_of_supply",
			GrossPaise:    grossPaise,
			TaxablePaise:  grossPaise,
			CgstPaise:     0,
			SgstPaise:     0,
			IgstPaise:     0,
			TotalTaxPaise: 0,
			SupplyType:    "intra",
			PlaceOfSupply: s.StateCode,
		}
	}

	// Tax Invoice - carve out tax from gross amount
	supplyType := ResolveSupplyType(s.StateCode, buyerGstin)
	split := SplitInclusiveTax(grossPaise, taxRate)
	taxParts := TaxSplitOnKnownTax(split.TotalTaxPaise, supplyType)

	placeOfSupply := s.StateCode
	if buyerGstin != nil && *buyerGstin != "" {
		if stateCode := StateCodeFromGstin(*buyerGstin); stateCode != nil {
			placeOfSupply = *stateCode
		}
	}

	return InvoiceTotals{
		TaxMode:       "inclusive",
		InvoiceType:   "tax_invoice",
		GrossPaise:    grossPaise,
		TaxablePaise:  split.TaxablePaise,
		CgstPaise:     taxParts.CgstPaise,
		SgstPaise:     taxParts.SgstPaise,
		IgstPaise:     taxParts.IgstPaise,
		TotalTaxPaise: split.TotalTaxPaise,
		SupplyType:    supplyType,
		PlaceOfSupply: placeOfSupply,
	}
}