package compliance

import (
	"os"
	"sync"

	"chitragupta/api/compliance/gst-providers"
	"chitragupta/api/compliance/portalerror"
)

// Provider is one GST portal behind the seam.
type Provider interface {
	RequestEInvoice(input gstproviders.IrnInput) (*gstproviders.EInvoiceResult, error)
	CancelEInvoice(irn, reason string, cred *gstproviders.PortalCredentials) (*gstproviders.CancelEInvoiceResult, error)
	RequestEWaybill(input gstproviders.EWaybillInput) (*gstproviders.EWaybillResult, error)
}

var (
	providers   = map[string]Provider{}
	providersMu sync.Mutex
)

func init() {
	// The providers that ship with the app. The deployment chooses one by name
	// (GST_PORTAL_PROVIDER); the official GST API (NIC/IRP) is the default one.
	RegisterProvider(gstproviders.NICProviderName, gstproviders.NicProvider)
}

// RegisterProvider registers a portal provider under a name — the value of GST_PORTAL_PROVIDER.
func RegisterProvider(name string, provider Provider) {
	providersMu.Lock()
	defer providersMu.Unlock()
	providers[name] = provider
}

// ProviderFor returns the provider this deployment is configured to use, or nil.
func ProviderFor() Provider {
	name := os.Getenv("GST_PORTAL_PROVIDER")
	if name == "" {
		return nil
	}
	providersMu.Lock()
	defer providersMu.Unlock()
	return providers[name]
}

// PortalConnected reports whether there is a portal to talk to.
func PortalConnected() bool {
	return ProviderFor() != nil
}

func requireProvider() (Provider, error) {
	p := ProviderFor()
	if p == nil {
		return nil, portalerror.New("The GST portal is not connected.", "PORTAL_NOT_CONNECTED", false, nil)
	}
	return p, nil
}

// RequestEInvoice asks the portal for an IRN.
func RequestEInvoice(input gstproviders.IrnInput) (*gstproviders.EInvoiceResult, error) {
	p, err := requireProvider()
	if err != nil {
		return nil, err
	}
	return p.RequestEInvoice(input)
}

// CancelEInvoice cancels an IRN on the portal.
func CancelEInvoice(irn, reason string, cred *gstproviders.PortalCredentials) (*gstproviders.CancelEInvoiceResult, error) {
	p, err := requireProvider()
	if err != nil {
		return nil, err
	}
	return p.CancelEInvoice(irn, reason, cred)
}

// RequestEWaybill asks the portal for an e-way bill.
func RequestEWaybill(input gstproviders.EWaybillInput) (*gstproviders.EWaybillResult, error) {
	p, err := requireProvider()
	if err != nil {
		return nil, err
	}
	return p.RequestEWaybill(input)
}