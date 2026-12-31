package handlers

import (
	"encoding/json"
	"net/http"
)

// decodeJSON decodes a JSON request body into v, tolerating an empty body.
func decodeJSON(r *http.Request, v interface{}) {
	if r == nil || r.Body == nil {
		return
	}
	dec := json.NewDecoder(r.Body)
	dec.UseNumber()
	_ = dec.Decode(v)
}