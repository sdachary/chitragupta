package gstproviders

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"chitragupta/api/compliance/portalerror"
)

const defaultBaseURL = "https://api.gst.gov.in"

// NICProviderName is the name this provider is registered under (the value of GST_PORTAL_PROVIDER).
const NICProviderName = "nic"

// PortalCredentials are the credentials of one call.
type PortalCredentials struct {
	Gstin               string
	AppKey              string
	Password            string
	Certificate         string
	CertificatePassword string
}

// AuthSession is a cached portal auth token.
type AuthSession struct {
	Gstin       string
	AppKey      string
	Authtoken   string
	ActionToken *string
	ExpiresAt   time.Time
}

var (
	tokenCache   = map[string]AuthSession{}
	tokenCacheMu sync.Mutex
)

// ResetAuthCache forgets every cached token. Used when the credentials change, and by the tests.
func ResetAuthCache() {
	tokenCacheMu.Lock()
	defer tokenCacheMu.Unlock()
	tokenCache = map[string]AuthSession{}
}

// rupees converts integer paise to rupees (the project rule: money is paise; the portal wants rupees).
func rupees(paise int64) float64 {
	v := float64(paise) / 100.0
	return math.Round(v*100) / 100
}

func rupeesF(v float64) float64 {
	return math.Round(v*100) / 100
}

func baseURL() string {
	u := os.Getenv("GST_PORTAL_BASE_URL")
	if u == "" {
		u = defaultBaseURL
	}
	return strings.TrimRight(u, "/")
}

// certificateBytes resolves the signing key: a PEM, base64-encoded (a PEM pasted as plain text also works).
func certificateBytes(value string) []byte {
	if value == "" {
		return nil
	}
	raw := strings.TrimSpace(value)
	if raw == "" {
		return nil
	}
	if strings.HasPrefix(raw, "-----BEGIN") {
		return []byte(raw)
	}
	dec, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil
	}
	return dec
}

// credentials resolves the credentials of this call, or errors — checked, not assumed.
func credentials(override *PortalCredentials) (*PortalCredentials, error) {
	var src PortalCredentials
	if override != nil {
		src = *override
	} else {
		src = PortalCredentials{
			Gstin:               os.Getenv("GST_PORTAL_GSTIN"),
			AppKey:              os.Getenv("GST_PORTAL_CLIENT_ID"),
			Password:            os.Getenv("GST_PORTAL_PASSWORD"),
			Certificate:         os.Getenv("GST_PORTAL_CERTIFICATE_BASE64"),
			CertificatePassword: os.Getenv("GST_PORTAL_CERTIFICATE_PASSWORD"),
		}
	}

	var missing []string
	if src.Gstin == "" {
		if override != nil {
			missing = append(missing, "gstin")
		} else {
			missing = append(missing, "GST_PORTAL_GSTIN")
		}
	}
	if src.AppKey == "" {
		if override != nil {
			missing = append(missing, "app key")
		} else {
			missing = append(missing, "GST_PORTAL_CLIENT_ID")
		}
	}
	if src.Password == "" {
		if override != nil {
			missing = append(missing, "password")
		} else {
			missing = append(missing, "GST_PORTAL_PASSWORD")
		}
	}
	if len(missing) > 0 {
		return nil, portalerror.New(
			fmt.Sprintf("The GST portal is not configured: %s are missing.", strings.Join(missing, ", ")),
			"PORTAL_NOT_CONFIGURED", false, nil)
	}

	return &src, nil
}

// assertCredentialMatchesSeller ensures the credential is the one the bill is filed under.
func assertCredentialMatchesSeller(cred *PortalCredentials, sellerGSTIN string) error {
	billGstin := strings.ToUpper(strings.TrimSpace(sellerGSTIN))
	if billGstin == "" {
		return nil
	}
	if strings.ToUpper(strings.TrimSpace(cred.Gstin)) != billGstin {
		return portalerror.New(
			fmt.Sprintf("The GST portal credential is for %s, and this bill is for %s. A bill is filed under its own seller GSTIN, so the credential has to match it.", cred.Gstin, billGstin),
			"PORTAL_CREDENTIAL_MISMATCH", false, nil)
	}
	return nil
}

// SignPayload signs a payload with the GSTIN's digital certificate (RSA-SHA256, base64).
func SignPayload(payload string, cred *PortalCredentials) (string, error) {
	certificate := certificateBytes(cred.Certificate)
	if certificate == nil {
		return "", portalerror.New(
			"This filing needs the signing certificate of the GSTIN. It is never stored: paste it with the filing, and it is used for that call only.",
			"PORTAL_CERTIFICATE_REQUIRED", false, nil)
	}

	block, _ := pem.Decode(certificate)
	if block == nil {
		return "", portalerror.New("The GST certificate could not be read as a PEM.", "PORTAL_CERTIFICATE_ERROR", false, nil)
	}
	if block.Headers["DEK-Info"] != "" {
		return "", portalerror.New("The GST certificate is an encrypted PEM; Go's stdlib cannot decrypt it here. Convert to an unencrypted PEM.", "PORTAL_CERTIFICATE_ERROR", false, nil)
	}

	var key *rsa.PrivateKey
	if parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes); err == nil {
		rsaKey, ok := parsed.(*rsa.PrivateKey)
		if !ok {
			return "", portalerror.New("The GST certificate is not an RSA key.", "PORTAL_CERTIFICATE_ERROR", false, nil)
		}
		key = rsaKey
	} else if parsed, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
		key = parsed
	} else {
		return "", portalerror.New("The GST certificate could not be parsed as a private key.", "PORTAL_CERTIFICATE_ERROR", false, nil)
	}

	hashed := sha256.Sum256([]byte(payload))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, hashed[:])
	if err != nil {
		return "", portalerror.New(fmt.Sprintf("The GST certificate could not be used: %v", err), "PORTAL_CERTIFICATE_ERROR", false, nil)
	}
	return base64.StdEncoding.EncodeToString(sig), nil
}

// Authenticate authenticates with the portal, caching the token per credential.
func Authenticate(otp, actionToken *string, cred *PortalCredentials) (*AuthSession, error) {
	if cred == nil {
		var err error
		cred, err = credentials(nil)
		if err != nil {
			return nil, err
		}
	}

	pwHash := sha256.Sum256([]byte(cred.Password))
	fingerprint := base64.RawURLEncoding.EncodeToString(pwHash[:])[:12]
	cacheKey := cred.Gstin + ":" + cred.AppKey + ":" + fingerprint

	tokenCacheMu.Lock()
	cached, ok := tokenCache[cacheKey]
	tokenCacheMu.Unlock()
	if ok && otp == nil && actionToken == nil && cached.ExpiresAt.After(time.Now()) {
		return &cached, nil
	}

	body := map[string]interface{}{
		"username": cred.Gstin,
		"password": cred.Password,
		"app_key":  cred.AppKey,
	}
	if otp != nil {
		body["otp"] = *otp
	}
	if actionToken != nil {
		body["action_token"] = *actionToken
	}

	res, err := http.Post(baseURL()+"/public/auth/login", "application/json", mustJSON(body))
	if err != nil {
		return nil, portalerror.New(fmt.Sprintf("The GST portal could not be reached: %v", err), "PORTAL_UNREACHABLE", true, nil)
	}
	defer res.Body.Close()

	text, _ := io.ReadAll(res.Body)
	var data map[string]interface{}
	if err := json.Unmarshal(text, &data); err != nil {
		return nil, portalerror.New(fmt.Sprintf("The GST portal answered with something that is not JSON (HTTP %d).", res.StatusCode), "PORTAL_BAD_RESPONSE", true, nil)
	}

	// An OTP challenge: the portal says so in the body, not with an error code.
	if at, _ := data["action_token"].(string); at != "" {
		if _, hasToken := data["authtoken"]; !hasToken {
			return nil, portalerror.New("The GST portal asks for an OTP for this GSTIN.", "PORTAL_OTP_REQUIRED", false, map[string]interface{}{"action_token": at})
		}
	}

	authtoken, _ := data["authtoken"].(string)
	if authtoken == "" {
		msg, _ := data["message"].(string)
		if msg == "" {
			msg, _ = data["error_description"].(string)
		}
		if msg == "" {
			msg = "The GST portal did not give an auth token."
		}
		code, _ := data["error_code"].(string)
		if code == "" {
			code = "PORTAL_AUTH_FAILED"
		}
		return nil, portalerror.New(msg, code, false, nil)
	}

	var actionTokenVal *string
	if at, _ := data["action_token"].(string); at != "" {
		actionTokenVal = &at
	}

	session := AuthSession{
		Gstin:       cred.Gstin,
		AppKey:      cred.AppKey,
		Authtoken:   authtoken,
		ActionToken: actionTokenVal,
		ExpiresAt:   time.Now().Add(30 * time.Minute),
	}
	tokenCacheMu.Lock()
	tokenCache[cacheKey] = session
	tokenCacheMu.Unlock()

	return &session, nil
}

type portalCallOpts struct {
	Signed     bool
	AuthOTP    *string
	AuthAction *string
	Credential *PortalCredentials
}

// portalCall makes a call to the portal (signed envelope or plain JSON).
func portalCall(path string, payload map[string]interface{}, opts portalCallOpts) (map[string]interface{}, error) {
	cred := opts.Credential
	if cred == nil {
		var err error
		cred, err = credentials(nil)
		if err != nil {
			return nil, err
		}
	}

	session, err := Authenticate(opts.AuthOTP, opts.AuthAction, cred)
	if err != nil {
		return nil, err
	}

	data, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	headers := map[string]string{
		"Content-Type": "application/json",
		"gstin":        session.Gstin,
		"app_key":      session.AppKey,
		"authtoken":    session.Authtoken,
		"action_token": "",
		"tranid":       newTranID(),
	}
	if session.ActionToken != nil {
		headers["action_token"] = *session.ActionToken
	}

	body := string(data)
	if opts.Signed {
		sign, err := SignPayload(string(data), cred)
		if err != nil {
			return nil, err
		}
		env := map[string]interface{}{
			"Data": base64.StdEncoding.EncodeToString(data),
			"Sign": sign,
		}
		bodyBytes, _ := json.Marshal(env)
		body = string(bodyBytes)
	}

	req, _ := http.NewRequest("POST", baseURL()+path, strings.NewReader(body))
	for k, v := range headers {
		req.Header.Set(k, v)
	}

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, portalerror.New(fmt.Sprintf("The GST portal could not be reached: %v", err), "PORTAL_UNREACHABLE", true, nil)
	}
	defer res.Body.Close()

	text, _ := io.ReadAll(res.Body)
	var answer map[string]interface{}
	if err := json.Unmarshal(text, &answer); err != nil {
		return nil, portalerror.New(fmt.Sprintf("The GST portal answered with something that is not JSON (HTTP %d).", res.StatusCode), "PORTAL_BAD_RESPONSE", true, nil)
	}

	status, _ := answer["Status"].(float64)
	success, hasSuccess := answer["success"].(bool)
	if res.StatusCode < 200 || res.StatusCode >= 300 || status == 0 || (hasSuccess && !success) {
		msg := extractErrorMessage(answer)
		code := extractErrorCode(answer)
		return nil, portalerror.New(msg, code, false, answer["Warning"])
	}

	return answer, nil
}

func extractErrorMessage(answer map[string]interface{}) string {
	if errObj, ok := answer["Error"].(map[string]interface{}); ok {
		if m, ok := errObj["ErrorMessage"].(string); ok && m != "" {
			return m
		}
	}
	for _, k := range []string{"error_description", "message"} {
		if m, ok := answer[k].(string); ok && m != "" {
			return m
		}
	}
	if errObj, ok := answer["error"].(map[string]interface{}); ok {
		if m, ok := errObj["message"].(string); ok && m != "" {
			return m
		}
	}
	return "The GST portal refused the request."
}

func extractErrorCode(answer map[string]interface{}) string {
	if errObj, ok := answer["Error"].(map[string]interface{}); ok {
		if c, ok := errObj["ErrorCode"].(string); ok && c != "" {
			return c
		}
	}
	if c, ok := answer["error_code"].(string); ok && c != "" {
		return c
	}
	return "PORTAL_REJECTED"
}

func newTranID() string {
	b := make([]byte, 16)
	rand.Read(b)
	return fmt.Sprintf("%x", b)
}

func mustJSON(v interface{}) io.Reader {
	b, _ := json.Marshal(v)
	return strings.NewReader(string(b))
}

// IrnInput is the input for building an IRN payload.
type IrnInput struct {
	Seller        map[string]interface{}
	Buyer         map[string]interface{}
	Lines         []map[string]interface{}
	InvoiceNumber string
	InvoiceDate   string
	PlaceOfSupply string
	Otp           *string
	ActionToken   *string
	Credentials   *PortalCredentials
}

// BuildIrnPayload builds the IRN payload: our bill, in the portal's schema.
func BuildIrnPayload(input IrnInput) map[string]interface{} {
	sellerState, _ := input.Seller["state_code"].(string)
	intraState := input.PlaceOfSupply == sellerState

	type group struct {
		TaxGrp      string
		Rate        float64
		TaxableAmt  int64
		CgstAmt     int64
		SgstAmt     int64
		IgstAmt     int64
	}
	groups := map[string]*group{}
	var groupOrder []string
	itemList := []map[string]interface{}{}
	var taxablePaise, taxPaise int64

	for index, line := range input.Lines {
		qty, _ := line["quantity"].(float64)
		unitPaise := int64(math.Round(toF(line["unit_price"]) * 100))
		lineTaxablePaise := int64(math.Round(qty * float64(unitPaise)))
		rate, _ := line["gst_rate"].(float64)

		var cgstPaise, sgstPaise, igstPaise int64
		if intraState {
			cgstPaise = int64(math.Round(float64(lineTaxablePaise) * rate / 200))
			sgstPaise = int64(math.Round(float64(lineTaxablePaise) * rate / 200))
		} else {
			igstPaise = int64(math.Round(float64(lineTaxablePaise) * rate / 100))
		}
		lineTaxPaise := cgstPaise + sgstPaise + igstPaise

		taxablePaise += lineTaxablePaise
		taxPaise += lineTaxPaise

		grpName := "CGST"
		if !intraState {
			grpName = "IGST"
		}
		key := fmt.Sprintf("%.2f:%s", rate, grpName)
		g, ok := groups[key]
		if !ok {
			g = &group{TaxGrp: grpName, Rate: rate}
			groups[key] = g
			groupOrder = append(groupOrder, key)
		}
		g.TaxableAmt += lineTaxablePaise
		g.CgstAmt += cgstPaise
		g.SgstAmt += sgstPaise
		g.IgstAmt += igstPaise

		txnDtls := map[string]interface{}{
			"ItemDesc":   line["item_name"],
			"Qty":        qty,
			"UnitQty":    qty,
			"Unit":       orDefault(line["unit"], "NOS"),
			"Rate":       rupees(unitPaise),
			"TotAmt":     rupees(lineTaxablePaise),
			"TaxableAmt": rupees(lineTaxablePaise),
			"AssAmt":     rupees(lineTaxablePaise),
			"GstRate":    rate,
			"CgstAmt":    rupees(cgstPaise),
			"SgstAmt":    rupees(sgstPaise),
			"IgstAmt":    rupees(igstPaise),
			"TotTaxAmt":  rupees(lineTaxPaise),
		}
		if hsn, ok := line["hsn_code"].(string); ok && hsn != "" {
			txnDtls["HsnCd"] = hsn
		}

		itemList = append(itemList, map[string]interface{}{
			"No":   index + 1,
			"Item": map[string]interface{}{"TxnDtls": txnDtls},
		})
	}

	var cgstTotal, sgstTotal, igstTotal int64
	for _, key := range groupOrder {
		g := groups[key]
		cgstTotal += g.CgstAmt
		sgstTotal += g.SgstAmt
		igstTotal += g.IgstAmt
	}

	taxGrpDetails := []map[string]interface{}{}
	for _, key := range groupOrder {
		g := groups[key]
		taxGrpDetails = append(taxGrpDetails, map[string]interface{}{
			"TaxGrp":      g.TaxGrp,
			"Rate":        g.Rate,
			"TaxableAmt":  rupees(g.TaxableAmt),
			"CgstAmt":     rupees(g.CgstAmt),
			"SgstAmt":     rupees(g.SgstAmt),
			"IgstAmt":     rupees(g.IgstAmt),
		})
	}

	buyerDtls := map[string]interface{}{
		"LglNm": input.Buyer["name"],
	}
	if g, ok := input.Buyer["gstin"].(string); ok && g != "" {
		buyerDtls["Btin"] = g
	}
	if a, ok := input.Buyer["address"].(string); ok && a != "" {
		buyerDtls["Addr1"] = a
	}
	if p, ok := input.Buyer["pincode"].(string); ok && p != "" {
		buyerDtls["Pstcd"] = p
	}
	if s, ok := input.Buyer["state_code"].(string); ok && s != "" {
		buyerDtls["Stcd"] = s
	}
	if p, ok := input.Buyer["phone"].(string); ok && p != "" {
		buyerDtls["Ph"] = p
	}
	if e, ok := input.Buyer["email"].(string); ok && e != "" {
		buyerDtls["Eml"] = e
	}

	payload := map[string]interface{}{
		"Version": "1.05",
		"Type":    "INV",
		"TranDtls": map[string]interface{}{
			"TaxSch": "GST",
			"RegRev": "R",
			"SupplyAttDtls": map[string]interface{}{
				"Dtls": map[string]interface{}{"Stcd": input.PlaceOfSupply},
			},
		},
		"BuyerDtls": buyerDtls,
		"ValDtls": map[string]interface{}{
			"InvVal":     rupees(taxablePaise),
			"TotInvVal":  rupees(taxablePaise),
			"TotTaxVal":  rupees(taxPaise),
			"AssVal":     rupees(taxablePaise),
			"CgstVal":    rupees(cgstTotal),
			"SgstVal":    rupees(sgstTotal),
			"IgstVal":    rupees(igstTotal),
			"TaxGrpDetails": taxGrpDetails,
		},
		"ItemList": itemList,
		"AmtDtls":  map[string]interface{}{"InvTotAmt": rupees(taxablePaise + taxPaise)},
		"DocDtls": map[string]interface{}{
			"DocTyp": "INV",
			"DocNo":  input.InvoiceNumber,
			"DocDt":  input.InvoiceDate,
		},
	}

	if gstin, ok := input.Seller["gstin"].(string); ok && gstin != "" {
		payload["SellerDtls"] = map[string]interface{}{"LglNm": input.Seller["name"]}
	}

	return payload
}

func toF(v interface{}) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	case int64:
		return float64(n)
	case json.Number:
		f, _ := n.Float64()
		return f
	}
	return 0
}

func orDefault(v interface{}, def string) string {
	if s, ok := v.(string); ok && s != "" {
		return s
	}
	return def
}

// EInvoiceResult is the result of an IRN request.
type EInvoiceResult struct {
	Irn          string
	AckNo        *string
	AckDate      *string
	SignedQRCode *string
	Provider     string
}

// CancelEInvoiceResult is the result of an IRN cancel.
type CancelEInvoiceResult struct {
	Irn          string
	CancelDate   *string
	CancelAckNo  *string
	Provider     string
}

// EWaybillResult is the result of an e-way bill request.
type EWaybillResult struct {
	EwaybillNumber string
	ValidFrom      *string
	ValidUntil     *string
	Provider       string
}

// RequestEInvoice asks the portal for an IRN.
func RequestEInvoice(input IrnInput) (*EInvoiceResult, error) {
	cred := input.Credentials
	if cred == nil {
		var err error
		cred, err = credentials(nil)
		if err != nil {
			return nil, err
		}
	}
	sellerGSTIN, _ := input.Seller["gstin"].(string)
	if err := assertCredentialMatchesSeller(cred, sellerGSTIN); err != nil {
		return nil, err
	}

	payload := BuildIrnPayload(input)

	var authOTP, authAction *string
	if input.Otp != nil || input.ActionToken != nil {
		authOTP = input.Otp
		authAction = input.ActionToken
	}

	body, err := portalCall("/einvoice/irp/api/irp", payload, portalCallOpts{Signed: true, AuthOTP: authOTP, AuthAction: authAction, Credential: cred})
	if err != nil {
		return nil, err
	}

	result, _ := body["Result"].(map[string]interface{})
	if result == nil {
		return nil, portalerror.New("The GST portal accepted the request but returned no IRN.", "PORTAL_NO_IRN", true, nil)
	}
	irn, _ := result["Irn"].(string)
	if irn == "" {
		return nil, portalerror.New("The GST portal accepted the request but returned no IRN.", "PORTAL_NO_IRN", true, nil)
	}

	return &EInvoiceResult{
		Irn:          irn,
		AckNo:        optString(result["AckNo"]),
		AckDate:      optString(result["AckDate"]),
		SignedQRCode: optString(result["SignedQRCode"]),
		Provider:     NICProviderName,
	}, nil
}

// CancelEInvoice cancels an IRN on the portal, with a reason.
func CancelEInvoice(irn, reason string, cred *PortalCredentials) (*CancelEInvoiceResult, error) {
	if cred == nil {
		var err error
		cred, err = credentials(nil)
		if err != nil {
			return nil, err
		}
	}
	payload := map[string]interface{}{"Irn": irn, "Reason": reason}
	body, err := portalCall("/einvoice/irp/api/cancel", payload, portalCallOpts{Signed: true, Credential: cred})
	if err != nil {
		return nil, err
	}
	result, _ := body["Result"].(map[string]interface{})
	if result == nil {
		result = map[string]interface{}{}
	}
	outIrn, _ := result["Irn"].(string)
	if outIrn == "" {
		outIrn = irn
	}
	return &CancelEInvoiceResult{
		Irn:         outIrn,
		CancelDate:  optString(result["CancelDate"]),
		CancelAckNo: optString(result["CancelAckNo"]),
		Provider:    NICProviderName,
	}, nil
}

// EWaybillInput is the input for an e-way bill request.
type EWaybillInput struct {
	Seller      map[string]interface{}
	Buyer       map[string]interface{}
	Transaction map[string]interface{}
	Vehicle     map[string]interface{}
	Distance    float64
	Document    map[string]interface{}
	Credentials *PortalCredentials
}

// RequestEWaybill asks the portal for an e-way bill.
func RequestEWaybill(input EWaybillInput) (*EWaybillResult, error) {
	cred := input.Credentials
	if cred == nil {
		var err error
		cred, err = credentials(nil)
		if err != nil {
			return nil, err
		}
	}
	sellerGSTIN, _ := input.Seller["gstin"].(string)
	if err := assertCredentialMatchesSeller(cred, sellerGSTIN); err != nil {
		return nil, err
	}

	txnDtls := map[string]interface{}{
		"TaxSch": "GST",
		"RegRev": "R",
		"SupplyAttDtls": map[string]interface{}{
			"Dtls": map[string]interface{}{"Stcd": input.Seller["state_code"]},
		},
	}

	buyerDtls := map[string]interface{}{"LglNm": input.Buyer["name"]}
	if g, ok := input.Buyer["gstin"].(string); ok && g != "" {
		buyerDtls["Btin"] = g
	}
	if a, ok := input.Buyer["address"].(string); ok && a != "" {
		buyerDtls["Addr1"] = a
	}
	if p, ok := input.Buyer["pincode"].(string); ok && p != "" {
		buyerDtls["Pstcd"] = p
	}
	if s, ok := input.Buyer["state_code"].(string); ok && s != "" {
		buyerDtls["Stcd"] = s
	}

	lines, _ := input.Transaction["lines"].([]interface{})
	itemList := []map[string]interface{}{}
	for index, l := range lines {
		line, _ := l.(map[string]interface{})
		if line == nil {
			continue
		}
		txn := map[string]interface{}{
			"ItemDesc": line["item_name"],
			"Qty":      toF(line["quantity"]),
			"UnitQty":  toF(line["quantity"]),
			"Unit":     orDefault(line["unit"], "NOS"),
			"Rate":     toF(line["unit_price"]),
			"TotAmt":   toF(line["total_price"]),
			"GstRate":  toF(line["gst_rate"]),
		}
		taxable := toF(line["taxable_value"])
		if taxable == 0 {
			taxable = toF(line["total_price"])
		}
		txn["TaxableAmt"] = taxable
		txn["AssAmt"] = taxable
		if hsn, ok := line["hsn_code"].(string); ok && hsn != "" {
			txn["HsnCd"] = hsn
		}
		itemList = append(itemList, map[string]interface{}{
			"No":   index + 1,
			"Item": map[string]interface{}{"TxnDtls": txn},
		})
	}

	assVal := toF(input.Transaction["taxableValue"])
	docDtls := map[string]interface{}{"DocTyp": "INV"}
	if input.Document != nil {
		if n, ok := input.Document["number"].(string); ok && n != "" {
			docDtls["DocNo"] = n
		}
		if d, ok := input.Document["date"].(string); ok && d != "" {
			docDtls["DocDt"] = d
		}
	}

	transDtls := map[string]interface{}{
		"TransMode": orDefault(input.Vehicle["transport_mode"], "1"),
		"TransDist": input.Distance,
	}
	if v, ok := input.Vehicle["vehicle_number"].(string); ok && v != "" {
		transDtls["TransNo"] = v
	}
	if t, ok := input.Vehicle["transporter_name"].(string); ok && t != "" {
		transDtls["TransIn"] = t
	}

	payload := map[string]interface{}{
		"Version":  "1.03",
		"TaxSch":   "GST",
		"Stcd":     input.Seller["state_code"],
		"TxnDtls":  txnDtls,
		"BuyerDtls": buyerDtls,
		"ValDtls":  map[string]interface{}{"AssVal": assVal, "OthAmt": 0},
		"DocDtls":  docDtls,
		"ItemList": itemList,
		"TransDtls": transDtls,
		"ExpDtls":  map[string]interface{}{"ExpDtls": []interface{}{}},
	}

	body, err := portalCall("/ewaybill/api/v1.03/ewaybill/", payload, portalCallOpts{Credential: cred})
	if err != nil {
		return nil, err
	}

	response, _ := body["response"].(map[string]interface{})
	if response == nil {
		response = map[string]interface{}{}
	}
	ewbNo, _ := response["ewayBillNo"].(string)
	if ewbNo == "" {
		return nil, portalerror.New("The GST portal accepted the request but returned no e-way bill number.", "PORTAL_NO_EWB", true, nil)
	}

	return &EWaybillResult{
		EwaybillNumber: ewbNo,
		ValidFrom:      optString(response["ewayBillDate"]),
		ValidUntil:     optString(response["validUpto"]),
		Provider:       NICProviderName,
	}, nil
}

func optString(v interface{}) *string {
	if s, ok := v.(string); ok && s != "" {
		return &s
	}
	return nil
}

// NICProvider groups the provider's operations.
type NICProvider struct{}

var NicProvider = NICProvider{}

func (NICProvider) RequestEInvoice(input IrnInput) (*EInvoiceResult, error) { return RequestEInvoice(input) }
func (NICProvider) CancelEInvoice(irn, reason string, cred *PortalCredentials) (*CancelEInvoiceResult, error) {
	return CancelEInvoice(irn, reason, cred)
}
func (NICProvider) RequestEWaybill(input EWaybillInput) (*EWaybillResult, error) { return RequestEWaybill(input) }

// keep rupeesF referenced to avoid unused warnings in some builds
var _ = rupeesF