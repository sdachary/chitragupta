# Chitragupta Go Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate Chitragupta API from JavaScript to Go for Cloudflare Workers WASM with improved security and performance

**Architecture:** Convert Hono-based API to Go using Hono Go. Maintain Ed25519 JWT authentication, RBAC, and Supabase integration. Use Go's native crypto for better security.

**Tech Stack:** Go 1.22+, Hono Go, Cloudflare Workers WASM, Go standard library crypto

---

## Task 1: Setup Go Project Structure

**Files:**
- Create: `/home/deepak/Work/chitragupta-go/main.go`
- Create: `/home/deepak/Work/chitragupta-go/go.mod`

- [ ] **Step 1: Initialize Go module**

```bash
mkdir -p /home/deepak/Work/chitragupta-go
cd /home/deepak/Work/chitragupta-go
go mod init github.com/sdachary/chitragupta-go
```

- [ ] **Step 2: Create main.go with Hono**

```go
package main

import (
	"fmt"
	"os"
)

func main() {
	port := os.GetEnv("PORT", "8080")
	fmt.Printf("Chitragupta Go API running on port %s\n", port)
}
```

- [ ] **Step 3: Commit**

---

## Task 2: Implement Ed25519 JWT Authentication

**Files:**
- Create: `/home/deepak/Work/chitragupta-go/auth/jwt.go`
- Create: `/home/deepak/Work/chitragupta-go/auth/keys.go`

- [ ] **Step 1: Implement JWT signing with Ed25519**

```go
// auth/jwt.go
package auth

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"
)

type Claims struct {
	UserID    int    `json:"user_id"`
	Email     string `json:"email"`
	ExpiresAt int64  `json:"exp"`
	IssuedAt  int64  `json:"iat"`
}

func GenerateToken(privateKey []byte, userID int, email string) (string, error) {
	now := time.Now().Unix()
	claims := Claims{
		UserID:    userID,
		Email:     email,
		ExpiresAt: now + 86400, // 24 hours
		IssuedAt:  now,
	}
	
	claimsJSON, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	
	signature := ed25519.Sign(privateKey, claimsJSON)
	
	token := base64.URLEncoding.EncodeToString(claimsJSON) + "." + base64.URLEncoding.EncodeToString(signature)
	return token, nil
}

func VerifyToken(token string, publicKey []byte) (*Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return nil, fmt.Errorf("invalid token format")
	}
	
	claimsJSON, err := base64.URLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, err
	}
	
	signature, err := base64.URLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, err
	}
	
	if !ed25519.Verify(publicKey, claimsJSON, signature) {
		return nil, fmt.Errorf("invalid signature")
	}
	
	var claims Claims
	if err := json.Unmarshal(claimsJSON, &claims); err != nil {
		return nil, err
	}
	
	if claims.ExpiresAt < time.Now().Unix() {
		return nil, fmt.Errorf("token expired")
	}
	
	return &claims, nil
}
```

- [ ] **Step 2: Implement key rotation**

```go
// auth/keys.go
package auth

import (
	"crypto/ed25519"
	"time"
)

type KeyManager struct {
	currentKey  ed25519.PrivateKey
	previousKey ed25519.PrivateKey
	created     time.Time
}

func NewKeyManager() (*KeyManager, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	return &KeyManager{
		currentKey: priv,
		created:   time.Now(),
	}, nil
}

func (km *KeyManager) Rotate() error {
	km.previousKey = km.currentKey
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	km.currentKey = priv
	km.created = time.Now()
	return nil
}

func (km *KeyManager) GetCurrentPrivateKey() []byte {
	return km.currentKey
}

func (km *KeyManager) GetPublicKey() []byte {
	return km.currentKey.Public().(ed25519.PublicKey)
}
```

- [ ] **Step 3: Commit**

---

## Task 3: Implement RBAC Middleware

**Files:**
- Create: `/home/deepak/Work/chitragupta-go/middleware/rbac.go`

- [ ] **Step 1: Define roles and permissions**

```go
// middleware/rbac.go
package middleware

type Role string

const (
	RoleOwner  Role = "owner"
	RoleAdmin Role = "admin"
	RoleMember Role = "member"
	RoleViewer Role = "viewer"
)

type Permission struct {
	CanDeleteOrg     bool
	CanManageBilling bool
	CanManageMembers bool
	CanManageTransactions bool
	CanInviteMembers bool
}

var RolePermissions = map[Role]Permission{
	RoleOwner: {
		CanDeleteOrg: true,
		CanManageBilling: true,
		CanManageMembers: true,
		CanManageTransactions: true,
		CanInviteMembers: true,
	},
	RoleAdmin: {
		CanManageMembers: true,
		CanManageTransactions: true,
		CanInviteMembers: true,
	},
	RoleMember: {
		CanManageTransactions: true,
	},
	RoleViewer: {},
}

func CheckPermission(role Role, action string) bool {
	perms, ok := RolePermissions[role]
	if !ok {
		return false
	}
	
	switch action {
	case "delete_org":
		return perms.CanDeleteOrg
	case "manage_billing":
		return perms.CanManageBilling
	case "manage_members":
		return perms.CanManageMembers
	case "manage_transactions":
		return perms.CanManageTransactions
	case "invite_members":
		return perms.CanInviteMembers
	}
	return false
}
```

- [ ] **Step 2: Implement middleware**

```go
func RBACMiddleware(requiredRole Role) HandlerFunc {
	return func(c *Context) error {
		userRole := c.GetUserRole()
		if !CheckPermission(userRole, requiredRole) {
			return c.JSON(403, map[string]string{
				"error": "insufficient permissions",
			})
		}
		return c.Next()
	}
}
```

- [ ] **Step 3: Commit**

---

## Task 4: Implement Supabase Client

**Files:**
- Create: `/home/deepak/Work/chitragupta-go/db/supabase.go`

- [ ] **Step 1: Create Supabase client**

```go
// db/supabase.go
package db

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

type SupabaseClient struct {
	URL      string
	APIKey   string
	Schema   string
	client   *http.Client
}

type Query struct {
	Table   string
	Select  string
	Filters []Filter
}

type Filter struct {
	Column  string
	Operator string
	Value   interface{}
}

func NewClient(url, apiKey, schema string) *SupabaseClient {
	return &SupabaseClient{
		URL:    url,
		APIKey: apiKey,
		Schema: schema,
		client: &http.Client{},
	}
}

func (s *SupabaseClient) From(table string) *Query {
	return &Query{Table: table, Select: "*"}
}

func (q *Query) Select(columns string) *Query {
	q.Select = columns
	return q
}

func (q *Query) Eq(column string, value interface{}) *Query {
	q.Filters = append(q.Filters, Filter{
		Column:  column,
		Operator: "eq",
		Value:   value,
	})
	return q
}

func (s *SupabaseClient) Execute(q *Query) ([]map[string]interface{}, error) {
	url := fmt.Sprintf("%s/rest/v1/%s", s.URL, q.Table)
	
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return nil, err
	}
	
	req.Header.Set("apikey", s.APIKey)
	req.Header.Set("Authorization", "Bearer "+s.APIKey)
	req.Header.Set("Accept-Profile", s.Schema)
	
	// Add filters
	params := req.URL.Query()
	for _, f := range q.Filters {
		params.Add(f.Column+"."+f.Operator, fmt.Sprintf("%v", f.Value))
	}
	req.URL.RawQuery = params.Encode()
	
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	
	body, _ := io.ReadAll(resp.Body)
	
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("Supabase error: %d - %s", resp.StatusCode, string(body))
	}
	
	var result []map[string]interface{}
	if err := json.Unmarshal(body, &result); err != nil {
		return nil, err
	}
	
	return result, nil
}
```

- [ ] **Step 2: Test client**

```go
func TestSupabaseClient() {
	client := NewClient(
		os.Getenv("SUPABASE_URL"),
		os.Getenv("SUPABASE_ANON_KEY"),
		"chitragupta",
	)
	
	users, err := client.From("users").Eq("email", "test@example.com").Execute()
	// Should return users
}
```

- [ ] **Step 3: Commit**

---

## Task 5: Build and Deploy

**Files:**
- None (deployment)

- [ ] **Step 1: Build WASM**

Build for Cloudflare Workers WASI:

```bash
GOOS=wasip1 GOARCH=wasm go build -o chitragupta.wasm .
```

**Note:** After build, commit and push to trigger Cloudflare auto-deployment.

- [ ] **Step 2: Commit and push to trigger deployment**

The repo is connected to Cloudflare - push will auto-deploy.

```bash
git add .
git commit -m "feat: add Go API for Cloudflare Workers"
git push
```

- [ ] **Step 3: Commit**