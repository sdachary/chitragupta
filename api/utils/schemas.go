package utils

import (
	"regexp"
)

// Password validation
var (
	uppercaseRegex = regexp.MustCompile(`[A-Z]`)
	lowercaseRegex = regexp.MustCompile(`[a-z]`)
	numberRegex    = regexp.MustCompile(`[0-9]`)
	specialRegex   = regexp.MustCompile(`[^A-Za-z0-9]`)
	emailRegex     = regexp.MustCompile(`^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$`)
	gstinRegex     = regexp.MustCompile(`^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`)
	panRegex       = regexp.MustCompile(`^[A-Z]{5}[0-9]{4}[A-Z]{1}$`)
	uuidRegex      = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

// LoginSchema represents login validation schema
type LoginSchema struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// SignupSchema represents signup validation schema
type SignupSchema struct {
	Email        string  `json:"email"`
	Password     string  `json:"password"`
	FullName     string  `json:"fullName"`
	BusinessName *string `json:"businessName,omitempty"`
	InviteCode   *string `json:"inviteCode,omitempty"`
	DateOfBirth  *string `json:"dateOfBirth,omitempty"`
}

// ForgotPasswordSchema represents forgot password validation schema
type ForgotPasswordSchema struct {
	Email string `json:"email"`
}

// SwitchOrgSchema represents switch organization validation schema
type SwitchOrgSchema struct {
	OrganizationID string `json:"organizationId"`
}

// InviteSchema represents invite validation schema
type InviteSchema struct {
	Email      string `json:"email"`
	Role       string `json:"role"`
	MemberName string `json:"memberName"`
}

// OrganizationSchema represents organization validation schema
type OrganizationSchema struct {
	Name     *string `json:"name,omitempty"`
	Settings *struct {
		Currency string `json:"currency"`
		Timezone string `json:"timezone"`
	} `json:"settings,omitempty"`
}

// OrganizationUpdateSchema represents organization update validation schema
type OrganizationUpdateSchema struct {
	Name                 *string `json:"name,omitempty"`
	SubscriptionTier     *string `json:"subscription_tier,omitempty"`
	Settings             *struct {
		Currency string `json:"currency"`
		Timezone string `json:"timezone"`
	} `json:"settings,omitempty"`
	Status               *string `json:"status,omitempty"`
	SilentPartnerEnabled *bool   `json:"silent_partner_enabled,omitempty"`
	ShopEnabled          *bool   `json:"shop_enabled,omitempty"`
}

// ProfileSchema represents profile validation schema
type ProfileSchema struct {
	ShopName     *string `json:"shop_name,omitempty"`
	OwnerName    *string `json:"owner_name,omitempty"`
	Email        *string `json:"email,omitempty"`
	Phone        *string `json:"phone,omitempty"`
	Gstin        *string `json:"gstin,omitempty"`
	BusinessName *string `json:"business_name,omitempty"`
	Address      *string `json:"address,omitempty"`
	StateCode    *string `json:"state_code,omitempty"`
}

// PartySchema represents party validation schema
type PartySchema struct {
	Name  string  `json:"name"`
	Phone *string `json:"phone,omitempty"`
	Gstin *string `json:"gstin,omitempty"`
	Pan   *string `json:"pan,omitempty"`
	Type  string  `json:"type"`
}

// StockSchema represents stock validation schema
type StockSchema struct {
	ItemName          string   `json:"item_name"`
	Category          *string  `json:"category,omitempty"`
	Unit              *string  `json:"unit,omitempty"`
	HsnCode           *string  `json:"hsn_code,omitempty"`
	Quantity          *float64 `json:"quantity,omitempty"`
	MinStockLevel     *float64 `json:"min_stock_level,omitempty"`
	LastPurchasePrice *float64 `json:"last_purchase_price,omitempty"`
	SellingPrice      *float64 `json:"selling_price,omitempty"`
}

// StockBatchSchema represents stock batch validation schema
type StockBatchSchema struct {
	BatchNo       string   `json:"batch_no"`
	ExpiryDate    *string  `json:"expiry_date,omitempty"`
	Quantity      float64  `json:"quantity"`
	PurchasePrice *float64 `json:"purchase_price,omitempty"`
	VariantID     *string  `json:"variant_id,omitempty"`
}

// StockVariantSchema represents stock variant validation schema
type StockVariantSchema struct {
	VariantName   string   `json:"variant_name"`
	SKU           *string  `json:"sku,omitempty"`
	SellingPrice  *float64 `json:"selling_price,omitempty"`
	Quantity      *float64 `json:"quantity,omitempty"`
	MinStockLevel *float64 `json:"min_stock_level,omitempty"`
}

// AdminSubscriptionSchema represents admin subscription validation schema
type AdminSubscriptionSchema struct {
	Tier      *string `json:"tier,omitempty"`
	Status    *string `json:"status,omitempty"`
	TrialDays *int    `json:"trial_days,omitempty"`
	Reason    *string `json:"reason,omitempty"`
}

// BaseTransactionSchema represents base transaction validation schema
type BaseTransactionSchema struct {
	Amount           *float64 `json:"amount,omitempty"`
	Type             string   `json:"type"`
	Description      *string  `json:"description,omitempty"`
	PartnerID        *string  `json:"partner_id,omitempty"`
	ServiceID        *string  `json:"service_id,omitempty"`
	HsnSacCode       *string  `json:"hsn_sac_code,omitempty"`
	GstRate          *float64 `json:"gst_rate,omitempty"`
	CgstAmount       *float64 `json:"cgst_amount,omitempty"`
	SgstAmount       *float64 `json:"sgst_amount,omitempty"`
	IgstAmount       *float64 `json:"igst_amount,omitempty"`
	InvoiceType      *string  `json:"invoice_type,omitempty"`
	PlaceOfSupply    *string  `json:"place_of_supply,omitempty"`
	CustomerName     *string  `json:"customer_name,omitempty"`
	CustomerID       *string  `json:"customer_id,omitempty"`
	RevenueAmount    *float64 `json:"revenue_amount,omitempty"`
	CostAmount       *float64 `json:"cost_amount,omitempty"`
	ExpenseBorneBy   *string  `json:"expense_borne_by,omitempty"`
	AmountReceivedBy *string  `json:"amount_received_by,omitempty"`
	NeedsRefinement  *bool    `json:"needs_refinement,omitempty"`
	Status           *string  `json:"status,omitempty"`
	CreatedAt        *string  `json:"created_at,omitempty"`
	Items            []struct {
		ItemName      string   `json:"item_name"`
		Quantity      float64  `json:"quantity"`
		PurchasePrice *float64 `json:"purchase_price,omitempty"`
		StockID       *string  `json:"stock_id,omitempty"`
		VariantID     *string  `json:"variant_id,omitempty"`
		BatchID       *string  `json:"batch_id,omitempty"`
	} `json:"items,omitempty"`
}

// TransactionSchema represents transaction validation schema
type TransactionSchema struct {
	BaseTransactionSchema
}

// ServiceSchema represents service validation schema
type ServiceSchema struct {
	Name         string  `json:"name"`
	PricePerUnit float64 `json:"price_per_unit"`
	Unit         string  `json:"unit"`
}

// GstConfigSchema represents GST config validation schema
type GstConfigSchema struct {
	HsnCode     string  `json:"hsn_code"`
	GstRate     float64 `json:"gst_rate"`
	IsInterState bool   `json:"is_inter_state"`
}

// OrgGstConfigSchema represents org GST config validation schema
type OrgGstConfigSchema struct {
	Gstin          *string  `json:"gstin,omitempty"`
	BusinessName   *string  `json:"business_name,omitempty"`
	Address        *string  `json:"address,omitempty"`
	StateCode      *string  `json:"state_code,omitempty"`
	DefaultHsnSac  *string  `json:"default_hsn_sac,omitempty"`
	DefaultGstRate *float64 `json:"default_gst_rate,omitempty"`
	InvoicePrefix  *string  `json:"invoice_prefix,omitempty"`
	IsRegistered   *bool    `json:"is_registered,omitempty"`
}

// TdsSchema represents TDS validation schema
type TdsSchema struct {
	TransactionID string  `json:"transaction_id"`
	RecipientName string  `json:"recipient_name"`
	RecipientTan  *string `json:"recipient_tan,omitempty"`
	Amount        float64 `json:"amount"`
	TdsRate       *float64 `json:"tds_rate,omitempty"`
	CertificateNo *string `json:"certificate_no,omitempty"`
	FilingPeriod  *string `json:"filing_period,omitempty"`
	SectionCode   string  `json:"section_code"`
}

// UpdateProfileSchema represents update profile validation schema
type UpdateProfileSchema struct {
	Name  *string `json:"name,omitempty"`
	Phone *string `json:"phone,omitempty"`
	UpiID *string `json:"upi_id,omitempty"`
	Pan   *string `json:"pan,omitempty"`
}

// OrgInviteSchema represents org invite validation schema
type OrgInviteSchema struct {
	Email    string  `json:"email"`
	UserType string  `json:"user_type"`
	Name     *string `json:"name,omitempty"`
}

// KarmaTransactionSchema represents karma transaction validation schema
type KarmaTransactionSchema struct {
	TaskID      string  `json:"task_id"`
	TaskType    string  `json:"task_type"`
	Amount      float64 `json:"amount"`
	WorkerID    *string `json:"worker_id,omitempty"`
	CompletedAt *string `json:"completed_at,omitempty"`
}

// KarmaPayoutSchema represents karma payout validation schema
type KarmaPayoutSchema struct {
	WorkerID string  `json:"worker_id"`
	Amount   float64 `json:"amount"`
	UpiID    *string `json:"upi_id,omitempty"`
	TaskID   *string `json:"task_id,omitempty"`
}

// AssetSchema represents asset validation schema
type AssetSchema struct {
	AssetID          string   `json:"asset_id"`
	AssetType        string   `json:"asset_type"`
	Cost             float64  `json:"cost"`
	DepreciationRate *float64 `json:"depreciation_rate,omitempty"`
	PurchaseDate     *string  `json:"purchase_date,omitempty"`
}

// RegisterSchema represents register validation schema
type RegisterSchema struct {
	Email        string  `json:"email"`
	Name         *string `json:"name,omitempty"`
	Phone        *string `json:"phone,omitempty"`
	BusinessName *string `json:"business_name,omitempty"`
	UpiID        *string `json:"upi_id,omitempty"`
	Pan          *string `json:"pan,omitempty"`
	Gstin        *string `json:"gstin,omitempty"`
	DateOfBirth  *string `json:"date_of_birth,omitempty"`
}

// InvitePartnerSchema represents invite partner validation schema
type InvitePartnerSchema struct {
	Email            *string `json:"email,omitempty"`
	PartnerName      string  `json:"partnerName"`
	Ownership        float64 `json:"ownership"`
	Role             string  `json:"role"`
	IsSilent         bool    `json:"is_silent"`
	Gstin            *string `json:"gstin,omitempty"`
	ConsentAccepted  bool    `json:"consent_accepted"`
}

// ValidationError represents a validation error
type ValidationError struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

func (e *ValidationError) Error() string {
	return e.Field + ": " + e.Message
}

// ValidatePassword validates a password against the rules
func ValidatePassword(password string) []ValidationError {
	errors := []ValidationError{}

	if len(password) < 8 {
		errors = append(errors, ValidationError{Field: "password", Message: "Password must be at least 8 characters"})
	}
	if !uppercaseRegex.MatchString(password) {
		errors = append(errors, ValidationError{Field: "password", Message: "Password must contain at least one uppercase letter"})
	}
	if !lowercaseRegex.MatchString(password) {
		errors = append(errors, ValidationError{Field: "password", Message: "Password must contain at least one lowercase letter"})
	}
	if !numberRegex.MatchString(password) {
		errors = append(errors, ValidationError{Field: "password", Message: "Password must contain at least one number"})
	}
	if !specialRegex.MatchString(password) {
		errors = append(errors, ValidationError{Field: "password", Message: "Password must contain at least one special character"})
	}

	return errors
}

// ValidateEmail validates an email address
func ValidateEmail(email string) []ValidationError {
	errors := []ValidationError{}

	if !emailRegex.MatchString(email) {
		errors = append(errors, ValidationError{Field: "email", Message: "Invalid email format"})
	}

	return errors
}

// ValidateGSTIN validates a GSTIN
func ValidateGSTIN(gstin string) []ValidationError {
	errors := []ValidationError{}

	if !gstinRegex.MatchString(gstin) {
		errors = append(errors, ValidationError{Field: "gstin", Message: "Invalid GSTIN format"})
	}

	return errors
}

// ValidatePAN validates a PAN
func ValidatePAN(pan string) []ValidationError {
	errors := []ValidationError{}

	if !panRegex.MatchString(pan) {
		errors = append(errors, ValidationError{Field: "pan", Message: "Invalid PAN format"})
	}

	return errors
}

// ValidateUUID validates a UUID
func ValidateUUID(uuid string) []ValidationError {
	errors := []ValidationError{}

	if !uuidRegex.MatchString(uuid) {
		errors = append(errors, ValidationError{Field: "uuid", Message: "Invalid UUID format"})
	}

	return errors
}

// ValidateLoginSchema validates a login schema
func ValidateLoginSchema(schema LoginSchema) []ValidationError {
	errors := []ValidationError{}

	errors = append(errors, ValidateEmail(schema.Email)...)

	if schema.Password == "" {
		errors = append(errors, ValidationError{Field: "password", Message: "Password is required"})
	}

	return errors
}

// ValidateSignupSchema validates a signup schema
func ValidateSignupSchema(schema SignupSchema) []ValidationError {
	errors := []ValidationError{}

	errors = append(errors, ValidateEmail(schema.Email)...)
	errors = append(errors, ValidatePassword(schema.Password)...)

	if len(schema.FullName) < 2 {
		errors = append(errors, ValidationError{Field: "fullName", Message: "Name too short"})
	}

	if schema.BusinessName != nil && len(*schema.BusinessName) < 2 {
		errors = append(errors, ValidationError{Field: "businessName", Message: "Business name too short"})
	}

	return errors
}

// ValidateTransactionSchema validates a transaction schema
func ValidateTransactionSchema(schema TransactionSchema) []ValidationError {
	errors := []ValidationError{}

	validTypes := map[string]bool{
		"income": true, "expense": true, "investment": true,
		"withdrawal": true, "settlement": true,
	}

	if !validTypes[schema.Type] {
		errors = append(errors, ValidationError{Field: "type", Message: "Invalid transaction type"})
	}

	// For income transactions, amount can be missing
	// For other types, amount is required
	if schema.Type != "income" && schema.Amount == nil {
		errors = append(errors, ValidationError{Field: "amount", Message: "Amount is required for non-income transactions"})
	}

	if schema.Amount != nil && *schema.Amount <= 0 {
		errors = append(errors, ValidationError{Field: "amount", Message: "Amount must be positive"})
	}

	if schema.Description != nil && len(*schema.Description) > 500 {
		errors = append(errors, ValidationError{Field: "description", Message: "Description too long"})
	}

	return errors
}

// ValidateOrgGstConfigSchema validates an org GST config schema
func ValidateOrgGstConfigSchema(schema OrgGstConfigSchema) []ValidationError {
	errors := []ValidationError{}

	if schema.Gstin != nil && *schema.Gstin != "" {
		errors = append(errors, ValidateGSTIN(*schema.Gstin)...)
	}

	if schema.DefaultGstRate != nil {
		validRates := []float64{0, 5, 12, 18, 28}
		valid := false
		for _, rate := range validRates {
			if *schema.DefaultGstRate == rate {
				valid = true
				break
			}
		}
		if !valid {
			errors = append(errors, ValidationError{Field: "default_gst_rate", Message: "Invalid GST rate"})
		}

		if *schema.DefaultGstRate < 0 || *schema.DefaultGstRate > 100 {
			errors = append(errors, ValidationError{Field: "default_gst_rate", Message: "GST rate must be between 0 and 100"})
		}
	}

	if schema.InvoicePrefix != nil && len(*schema.InvoicePrefix) > 5 {
		errors = append(errors, ValidationError{Field: "invoice_prefix", Message: "Invoice prefix too long"})
	}

	return errors
}

// ValidateUpdateProfileSchema validates an update profile schema
func ValidateUpdateProfileSchema(schema UpdateProfileSchema) []ValidationError {
	errors := []ValidationError{}

	if schema.Pan != nil && *schema.Pan != "" {
		errors = append(errors, ValidatePAN(*schema.Pan)...)
	}

	return errors
}

// ValidateInvitePartnerSchema validates an invite partner schema
func ValidateInvitePartnerSchema(schema InvitePartnerSchema) []ValidationError {
	errors := []ValidationError{}

	if schema.Email != nil && *schema.Email != "" {
		errors = append(errors, ValidateEmail(*schema.Email)...)
	}

	if len(schema.PartnerName) < 1 {
		errors = append(errors, ValidationError{Field: "partnerName", Message: "Partner name required"})
	}

	if schema.Ownership < 0 || schema.Ownership > 100 {
		errors = append(errors, ValidationError{Field: "ownership", Message: "Ownership must be between 0 and 100"})
	}

	if !schema.ConsentAccepted {
		errors = append(errors, ValidationError{Field: "consent_accepted", Message: "You must confirm the partner has consented to data storage per the Privacy Policy."})
	}

	return errors
}