package compliance

import (
	"database/sql"
	"os"
	"strings"

	"chitragupta/api/compliance/gst-providers"
	"chitragupta/api/utils"
)

// PortalCredential is the credential to file one bill with.
type PortalCredential struct {
	Gstin               string
	AppKey              string
	Password            string
	Certificate         string
	CertificatePassword string
	Source              string // "shop" or "deployment"
}

// ToProvider converts to the provider's credential type.
func (c *PortalCredential) ToProvider() *gstproviders.PortalCredentials {
	return &gstproviders.PortalCredentials{
		Gstin:               c.Gstin,
		AppKey:              c.AppKey,
		Password:            c.Password,
		Certificate:         c.Certificate,
		CertificatePassword: c.CertificatePassword,
	}
}

// NormaliseGstin normalises a GSTIN: upper case, trimmed. A GSTIN is compared
// in upper case; the portal writes it that way.
func NormaliseGstin(gstin string) string {
	return strings.ToUpper(strings.TrimSpace(gstin))
}

// GetPortalCredential returns the credential to file this bill with, or nil when
// there is none.
//
// The lookup is by (workspace, GSTIN) on purpose: a shop may hold several
// registrations, and a credential belongs to the registration it was issued
// for. The GSTIN on the bill decides which one is used — never the other way
// round.
//
// The signing certificate is not here: the owner decided that we never hold a
// customer's private signing key. It is supplied per filing and used for that
// call only.
func GetPortalCredential(db *sql.DB, workspaceID, gstin string) (*PortalCredential, error) {
	wanted := NormaliseGstin(gstin)
	if wanted == "" {
		return nil, nil
	}

	// The shop's own credential.
	var appKeyEnc, passwordEnc string
	err := db.QueryRow(`
		SELECT app_key_enc, password_enc
		FROM workspace_gst_credentials
		WHERE workspace_id = $1 AND gstin = $2
	`, workspaceID, wanted).Scan(&appKeyEnc, &passwordEnc)

	if err == nil {
		appKey, err := utils.DecryptSecret(appKeyEnc)
		if err != nil {
			return nil, err
		}
		password, err := utils.DecryptSecret(passwordEnc)
		if err != nil {
			return nil, err
		}
		return &PortalCredential{
			Gstin:    wanted,
			AppKey:   appKey,
			Password: password,
			Source:   "shop",
		}, nil
	}
	if err != sql.ErrNoRows {
		return nil, err
	}

	// The deployment's own credential — but only for the deployment's own GSTIN.
	// This is the single-shop install: the deployment files for the shop it was
	// set up for, and for nobody else.
	envGstin := NormaliseGstin(os.Getenv("GST_PORTAL_GSTIN"))
	if envGstin != "" && envGstin == wanted {
		return &PortalCredential{
			Gstin:               envGstin,
			AppKey:              os.Getenv("GST_PORTAL_CLIENT_ID"),
			Password:            os.Getenv("GST_PORTAL_PASSWORD"),
			Certificate:         os.Getenv("GST_PORTAL_CERTIFICATE_BASE64"),
			CertificatePassword: os.Getenv("GST_PORTAL_CERTIFICATE_PASSWORD"),
			Source:              "deployment",
		}, nil
	}

	return nil, nil
}