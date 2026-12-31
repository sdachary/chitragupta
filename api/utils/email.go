package utils

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"time"
)

const (
	EmailFrom = "Chitragupta <noreply@vayalabs.in>"
	ResendAPIURL = "https://api.resend.com/emails"
)

// EmailRequest represents an email sending request
type EmailRequest struct {
	To      string `json:"to"`
	Subject string `json:"subject"`
	HTML    string `json:"html"`
	Text    string `json:"text,omitempty"`
}

// ResendRequest represents the request to Resend API
type ResendRequest struct {
	From    string `json:"from"`
	To      string `json:"to"`
	Subject string `json:"subject"`
	HTML    string `json:"html"`
	Text    string `json:"text"`
}

// ResendResponse represents the response from Resend API
type ResendResponse struct {
	ID      string `json:"id"`
	Object  string `json:"object"`
	Created int64  `json:"created_at"`
}

// SendEmail sends an email via Resend's REST API
func SendEmail(req EmailRequest) (bool, error) {
	apiKey := os.Getenv("RESEND_API_KEY")
	if apiKey == "" {
		// Log that email was skipped
		fmt.Printf(`{"email":"skipped (no RESEND_API_KEY)","to":%q,"subject":%q}`+"\n", req.To, req.Subject)
		return false, nil
	}

	// Generate text version from HTML if not provided
	text := req.Text
	if text == "" {
		// Strip HTML tags and truncate to 500 chars
		re := regexp.MustCompile(`<[^>]*>`)
		text = re.ReplaceAllString(req.HTML, "")
		if len(text) > 500 {
			text = text[:500]
		}
	}

	// Create request
	resendReq := ResendRequest{
		From:    EmailFrom,
		To:      req.To,
		Subject: req.Subject,
		HTML:    req.HTML,
		Text:    text,
	}

	jsonData, err := json.Marshal(resendReq)
	if err != nil {
		fmt.Printf(`{"email":"failed","error":%q,"subject":%q}`+"\n", err.Error(), req.Subject)
		return false, err
	}

	// Create HTTP request
	client := &http.Client{
		Timeout: 10 * time.Second,
	}

	httpReq, err := http.NewRequest("POST", ResendAPIURL, bytes.NewBuffer(jsonData))
	if err != nil {
		fmt.Printf(`{"email":"failed","error":%q,"subject":%q}`+"\n", err.Error(), req.Subject)
		return false, err
	}

	httpReq.Header.Set("Authorization", "Bearer "+apiKey)
	httpReq.Header.Set("Content-Type", "application/json")

	// Send request
	resp, err := client.Do(httpReq)
	if err != nil {
		fmt.Printf(`{"email":"failed","error":%q,"subject":%q}`+"\n", err.Error(), req.Subject)
		return false, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		fmt.Printf(`{"email":"failed","error":%q,"subject":%q}`+"\n", err.Error(), req.Subject)
		return false, err
	}

	if resp.StatusCode != http.StatusOK {
		fmt.Printf(`{"email":"failed","status":%d,"subject":%q,"error":%q}`+"\n",
			resp.StatusCode, req.Subject, string(body))
		return false, fmt.Errorf("Resend API returned status %d", resp.StatusCode)
	}

	// Log success
	fmt.Printf(`{"email":"sent","to":%q,"subject":%q}`+"\n", req.To, req.Subject)
	return true, nil
}

// SendEmailSimple sends a simple email with just to, subject, and body
func SendEmailSimple(to, subject, body string) (bool, error) {
	return SendEmail(EmailRequest{
		To:      to,
		Subject: subject,
		HTML:    body,
	})
}