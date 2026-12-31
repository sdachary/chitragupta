package schemas

// ComplianceSchemas represents the compliance/DPDP OpenAPI schemas
type ComplianceSchemas map[string]Schema

// DPDPSchemas represents the DPDP OpenAPI schemas
type DPDPSchemas map[string]Schema

// GetComplianceSchemas returns the compliance schemas
func GetComplianceSchemas() ComplianceSchemas {
	return ComplianceSchemas{
		"GSTConfig": Schema{
			Type: "object",
			Properties: map[string]Property{
				"gstin": {
					Type: "string",
				},
				"default_hsn_sac": {
					Type: "string",
				},
				"default_gst_rate": {
					Type: "number",
				},
			},
		},
		"TDSEntry": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"workspace_id": {
					Type:   "string",
					Format: "uuid",
				},
				"section_code": {
					Type: "string",
				},
				"recipient_name": {
					Type: "string",
				},
				"recipient_tan": {
					Type: "string",
				},
				"amount_paise": {
					Type: "integer",
				},
				"tds_amount_paise": {
					Type: "integer",
				},
				"tds_rate": {
					Type: "number",
				},
				"certificate_no": {
					Type: "string",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"ReconciliationResult": Schema{
			Type: "object",
			Properties: map[string]Property{
				"matched": {
					Type: "integer",
				},
				"unmatched_ours": {
					Type: "integer",
				},
				"unmatched_theirs": {
					Type: "integer",
				},
				"total_difference_paise": {
					Type: "integer",
				},
			},
		},
		"Form26QStatement": Schema{
			Type: "object",
			Properties: map[string]Property{
				"form": {
					Type: "string",
				},
				"statementType": {
					Type: "string",
				},
				"generatedAt": {
					Type:   "string",
					Format: "date-time",
				},
				"deductor": {
					Type: "object",
					Properties: map[string]Property{
						"name": {
							Type: "string",
						},
						"pan": {
							Type: "string",
						},
					},
				},
				"period": {
					Type: "object",
					Properties: map[string]Property{
						"fy": {
							Type: "string",
						},
						"fyStartYear": {
							Type: "integer",
						},
						"quarter": {
							Type: "integer",
						},
						"startDate": {
							Type: "string",
						},
						"endDate": {
							Type: "string",
						},
					},
				},
				"fields": {
					Type: "object",
					Properties: map[string]Property{
						"annexureA": {
							Type: "array",
						},
						"annexureB": {
							Type: "array",
						},
					},
				},
				"annexureA": {
					Type: "array",
				},
				"annexureB": {
					Type: "array",
				},
				"totals": {
					Type: "object",
					Properties: map[string]Property{
						"amountPaidPaise": {
							Type: "integer",
						},
						"tdsDeductedPaise": {
							Type: "integer",
						},
						"tdsNotDepositedPaise": {
							Type: "integer",
						},
						"entries": {
							Type: "integer",
						},
					},
				},
				"warnings": {
					Type: "array",
				},
			},
		},
	}
}

// GetDPDPSchemas returns the DPDP schemas
func GetDPDPSchemas() DPDPSchemas {
	return DPDPSchemas{
		"ConsentRecord": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"user_id": {
					Type:   "string",
					Format: "uuid",
				},
				"feature": {
					Type: "string",
				},
				"granted": {
					Type: "boolean",
				},
				"consent_version_id": {
					Type:   "string",
					Format: "uuid",
				},
				"ip_address": {
					Type: "string",
				},
				"user_agent": {
					Type: "string",
				},
				"granted_at": {
					Type:   "string",
					Format: "date-time",
				},
				"revoked_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"ConsentVersion": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"version": {
					Type: "string",
				},
				"document_url": {
					Type: "string",
				},
				"effective_date": {
					Type:   "string",
					Format: "date-time",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"Grievance": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"reference_number": {
					Type: "string",
				},
				"name": {
					Type: "string",
				},
				"email": {
					Type:   "string",
					Format: "email",
				},
				"phone": {
					Type: "string",
				},
				"grievance_type": {
					Type: "string",
				},
				"description": {
					Type: "string",
				},
				"status": {
					Type: "string",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
				"acknowledged_at": {
					Type:   "string",
					Format: "date-time",
				},
				"resolved_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"DeletionRequest": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"user_id": {
					Type:   "string",
					Format: "uuid",
				},
				"status": {
					Type: "string",
				},
				"scheduled_for": {
					Type:   "string",
					Format: "date-time",
				},
				"cancel_token": {
					Type:   "string",
					Format: "uuid",
				},
				"metadata": {
					Type: "object",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
				"completed_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"PiiAuditLog": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"user_id": {
					Type:   "string",
					Format: "uuid",
				},
				"action": {
					Type: "string",
				},
				"resource_type": {
					Type: "string",
				},
				"resource_id": {
					Type: "string",
				},
				"ip_address": {
					Type: "string",
				},
				"user_agent": {
					Type: "string",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"CustomerErasureRequest": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"workspace_id": {
					Type:   "string",
					Format: "uuid",
				},
				"status": {
					Type: "string",
				},
				"source": {
					Type: "string",
				},
				"identifiers": {
					Type: "object",
				},
				"metadata": {
					Type: "object",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
				"verified_at": {
					Type:   "string",
					Format: "date-time",
				},
				"completed_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"CustomerErasureRow": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"request_id": {
					Type:   "string",
					Format: "uuid",
				},
				"workspace_id": {
					Type:   "string",
					Format: "uuid",
				},
				"table_name": {
					Type: "string",
				},
				"row_id": {
					Type:   "string",
					Format: "uuid",
				},
				"fields": {
					Type: "array",
				},
				"anonymised_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
	}
}