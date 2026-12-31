package utils

// IsHoneypotSubmission checks if a submission is from a bot
// Bots fill and POST the hidden "website" field that humans never see.
// A non-empty string is considered a bot.
func IsHoneypotSubmission(body map[string]interface{}) bool {
	if body == nil {
		return false
	}

	website, exists := body["website"]
	if !exists {
		return false
	}

	websiteStr, ok := website.(string)
	if !ok {
		return false
	}

	return len(websiteStr) > 0
}