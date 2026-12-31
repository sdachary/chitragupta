package middleware

import (
	"context"
	"database/sql"
	"net/http"
)

// Organization represents an organization/workspace
type Organization struct {
	ID                   string  `json:"id"`
	Name                 string  `json:"name"`
	Status               string  `json:"status"`
	SubscriptionTier     string  `json:"subscriptionTier"`
	TrialEnd             *string `json:"trialEnd,omitempty"`
	SilentPartnerEnabled bool    `json:"silentPartnerEnabled"`
	ShopEnabled          bool    `json:"shopEnabled"`
}

// Membership represents a workspace membership
type Membership struct {
	ID                  string  `json:"id"`
	WorkspaceID         string  `json:"workspace_id"`
	UserID              string  `json:"user_id"`
	MemberName          string  `json:"member_name"`
	Role                string  `json:"role"`
	OwnershipPercentage float64 `json:"ownership_percentage"`
	IsActive            bool    `json:"is_active"`
	IsSilent            bool    `json:"is_silent"`
	Gstin               *string `json:"gstin,omitempty"`
}

// Context keys
type contextKey string

const (
	organizationIDContextKey   contextKey = "organizationId"
	organizationContextKey     contextKey = "organization"
	membershipContextKey       contextKey = "membership"
)

// OrganizationContextMiddleware extracts organization ID and sets it in context
func OrganizationContextMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user := GetUser(r.Context())

		// Try path params first (Go 1.22+ ServeMux patterns), then query param.
		orgID := r.PathValue("org_id")
		if orgID == "" {
			orgID = r.PathValue("businessId")
		}
		if orgID == "" {
			orgID = r.URL.Query().Get("org_id")
		}

		// Fall back to user's organization
		if orgID == "" && user.OrganizationID != nil {
			orgID = *user.OrganizationID
		}

		if orgID == "" {
			HTTPError(w, http.StatusBadRequest, "INVALID_INPUT", "Organization ID required. Provide as query param ?org_id= or in JWT claims.")
			return
		}

		// Set organization ID in context
		ctx := context.WithValue(r.Context(), organizationIDContextKey, orgID)
		next(w, r.WithContext(ctx))
	}
}

// OrganizationValidationMiddleware validates user's membership in the organization
func OrganizationValidationMiddleware(db *sql.DB, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user := GetUser(r.Context())
		orgID := GetOrganizationID(r.Context())

		if orgID == "" {
			HTTPError(w, http.StatusBadRequest, "INVALID_INPUT", "Organization ID required")
			return
		}

		// Get membership
		var membership Membership
		err := db.QueryRow(`
			SELECT id, workspace_id, user_id, member_name, role,
			       ownership_percentage, is_active, is_silent, gstin
			FROM workspace_members
			WHERE user_id = $1 AND workspace_id = $2
		`, user.UserID, orgID).Scan(&membership.ID, &membership.WorkspaceID, &membership.UserID,
			&membership.MemberName, &membership.Role, &membership.OwnershipPercentage,
			&membership.IsActive, &membership.IsSilent, &membership.Gstin)

		if err != nil {
			HTTPError(w, http.StatusForbidden, "MEMBERSHIP_NOT_FOUND", "Access denied: You do not belong to this organization")
			return
		}

		if !membership.IsActive {
			HTTPError(w, http.StatusForbidden, "MEMBER_INACTIVE", "Your membership is inactive. Contact your organization admin.")
			return
		}

		// Get organization
		var organization Organization
		err = db.QueryRow(`
			SELECT id, name, status, subscription_tier, trial_end,
			       silent_partner_enabled, shop_enabled
			FROM workspaces
			WHERE id = $1
		`, orgID).Scan(&organization.ID, &organization.Name, &organization.Status,
			&organization.SubscriptionTier, &organization.TrialEnd,
			&organization.SilentPartnerEnabled, &organization.ShopEnabled)

		if err != nil {
			HTTPError(w, http.StatusNotFound, "ORG_NOT_FOUND", "Organization not found")
			return
		}

		if organization.Status == "suspended" {
			HTTPError(w, http.StatusForbidden, "ORG_SUSPENDED", "Organization is suspended. Please contact support.")
			return
		}

		// Set organization and membership in context
		ctx := context.WithValue(r.Context(), organizationContextKey, organization)
		ctx = context.WithValue(ctx, membershipContextKey, membership)
		next(w, r.WithContext(ctx))
	}
}

// GetOrganizationID retrieves the organization ID from the request context
func GetOrganizationID(ctx context.Context) string {
	orgID, ok := ctx.Value(organizationIDContextKey).(string)
	if !ok {
		return ""
	}
	return orgID
}

// GetOrganization retrieves the organization from the request context
func GetOrganization(ctx context.Context) Organization {
	org, ok := ctx.Value(organizationContextKey).(Organization)
	if !ok {
		return Organization{}
	}
	return org
}

// GetMembership retrieves the membership from the request context
func GetMembership(ctx context.Context) Membership {
	membership, ok := ctx.Value(membershipContextKey).(Membership)
	if !ok {
		return Membership{}
	}
	return membership
}