package business

// Capabilities map of capability names to descriptions
var Capabilities = map[string]string{
	"transactions": "Transactions",
	"services":     "Services",
	"invoices":     "Invoices",
	"budgets":      "Budgets",
	"approvals":    "Approvals",
	"settlements":  "Settlements",
	"recurring":    "Recurring transactions",
	"compliance":   "Compliance reports",
	"dpdp":         "DPDP requests",
	"partners":     "Partners & ownership",
	"reports":      "Reports",
	"inventory":    "Inventory",
	"parties":      "Parties",
	"purchases":    "Purchases",
	"sales":        "Sales",
	"gst":          "GST",
	"ewaybill":     "E-way bill",
	"tds":          "TDS",
	"einvoice":     "E-invoice",
}

// General capabilities list
var General = []string{
	"transactions", "services", "invoices", "budgets", "approvals",
	"settlements", "recurring", "compliance", "dpdp", "partners", "reports",
}

// Jewellery capabilities list
var Jewellery = append([]string{
	"transactions", "services", "invoices", "budgets", "approvals",
	"settlements", "recurring", "compliance", "dpdp", "partners", "reports",
}, "inventory", "parties", "purchases", "sales", "gst", "ewaybill", "tds", "einvoice")

// Verticals map of vertical names to capability lists
var Verticals = map[string][]string{
	"general":   General,
	"jewellery": Jewellery,
}

// PresetFor returns the preset capabilities for a vertical
func PresetFor(vertical string) []string {
	if capabilities, exists := Verticals[vertical]; exists {
		return capabilities
	}
	return General
}

// EnabledCapabilities returns the enabled capabilities with overrides applied
func EnabledCapabilities(vertical string, overrides map[string]interface{}) []string {
	// Start with preset
	preset := PresetFor(vertical)
	on := make(map[string]bool)
	for _, capability := range preset {
		on[capability] = true
	}

	// Apply overrides
	for name, value := range overrides {
		// Check if capability exists
		if _, exists := Capabilities[name]; !exists {
			continue
		}

		switch v := value.(type) {
		case bool:
			if v {
				on[name] = true
			} else {
				delete(on, name)
			}
		}
	}

	// Convert to slice
	result := make([]string, 0, len(on))
	for capability := range on {
		result = append(result, capability)
	}

	return result
}

// OverridesFor returns the override map for a wanted set of capabilities
func OverridesFor(vertical string, wanted []string) map[string]interface{} {
	// Get preset
	preset := PresetFor(vertical)
	presetSet := make(map[string]bool)
	for _, capability := range preset {
		presetSet[capability] = true
	}

	// Filter wanted to only include valid capabilities
	wantSet := make(map[string]bool)
	for _, name := range wanted {
		if _, exists := Capabilities[name]; exists {
			wantSet[name] = true
		}
	}

	// Build override map
	out := make(map[string]interface{})

	// Add capabilities that are wanted but not in preset
	for name := range wantSet {
		if !presetSet[name] {
			out[name] = true
		}
	}

	// Add capabilities that are in preset but not wanted
	for name := range presetSet {
		if !wantSet[name] {
			out[name] = false
		}
	}

	return out
}