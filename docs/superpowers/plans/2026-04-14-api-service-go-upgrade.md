# Chitragupta API Service Go Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade chitragupta API service from JavaScript to Go while preserving existing functionality and improving performance

**Architecture:** Keep existing file structure but rewrite _worker.js in Go, maintaining the same API interface and behavior

**Tech Stack:** Go 1.22+ (targeting WebAssembly for Cloudflare Workers), preserving existing JavaScript interface

---

## Task 1: Analyze Current API Service

**Files:**
- Read: `/home/deepak/Work/chitragupta/public/_worker.js`

- [ ] **Step 1: Document current functionality**
  - List all API endpoints and their HTTP methods
  - Identify middleware (authentication, rate limiting, CORS, logging)
  - Identify dependencies (Supabase client, JWT handling, RBAC)
  - Note environment variables used
  - Document caching strategy and TTL values

- [ ] **Step 2: Identify upgrade goals**
  - Preserve exact same API endpoints and behavior
  - Improve performance through Go compilation
  - Maintain compatibility with existing JavaScript frontend
  - Keep security features (Ed25519 JWT, RBAC, rate limiting)
  - Keep caching layer for reports and budgets

- [ ] **Step 3: Commit analysis**

## Task 2: Create Go Implementation Structure

**Files:**
- Create: `/home/deepak/Work/chitragupta/public/_worker_go.go`
- Create: `/home/deepak/Work/chitragupta/public/_worker_go_test.go`

- [ ] **Step 1: Set up Go file with package declaration**
  ```go
  package main
  
  // API service implementation in Go
  ```

- [ ] **Step 2: Define exported functions matching JavaScript interface**
  - All HTTP handler functions for each endpoint
  - Middleware functions (auth, rate limiting, etc.)
  - Helper functions (database queries, JWT validation, etc.)

- [ ] **Step 3: Define supporting types and constants**
  - HTTP status codes and response structures
  - JWT claims and token structures
  - Database query structures
  - Middleware function signatures

- [ ] **Step 4: Commit structure**

## Task 3: Implement Core Functions

**Files:**
- Edit: `/home/deepak/Work/chitragupta/public/_worker_go.go`

- [ ] **Step 1: Implement HTTP routing**
  - Create router with all existing endpoints
  - Preserve exact paths and HTTP methods
  - Match JavaScript handler behavior exactly

- [ ] **Step 2: Implement authentication middleware**
  - Ed25519 JWT validation using crypto/ed25519
  - Verify CF Access JWT when enabled
  - Extract user info from valid tokens
  - Handle token expiration and invalid tokens

- [ ] **Step 3: Implement RBAC middleware**
  - Role-based access control (Owner, Admin, Member, Viewer)
  - Permission checking for each endpoint
  - Middleware that enforces access rules

- [ ] **Step 4: Implement rate limiting middleware**
  - KV-based rate limiting with TTL
  - Different limits for different endpoint types
  - Proper headers: X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset

- [ ] **Step 5: Implement Supabase client**
  - HTTP client with proper headers (apikey, Authorization, Accept-Profile)
  - Query builder methods (Select, Where, etc.)
  - Error handling for Supabase responses

- [ ] **Step 6: Implement caching layer**
  - KV-based caching with configurable TTL
  - Cache keys based on orgId and query parameters
  - Automatic expiration and cache invalidation

- [ ] **Step 7: Implement helper functions**
  - Password hashing and verification (PBKDF2)
  - Dynamic ownership calculation
  - Audit logging
  - Dynamic TLS certificate handling

- [ ] **Step 8: Commit core implementation**

## Task 4: Test and Verify Compatibility

**Files:**
- Edit: `/home/deepak/Work/chitragupta/public/_worker_go_test.go`

- [ ] **Step 1: Write unit tests for each function**
  - Test JWT signing and verification
  - Test RBAC permission checking
  - Test rate limiting behavior
  - Test Supabase query building
  - Test caching logic
  - Test helper functions (hashing, ownership calc)

- [ ] **Step 2: Write integration tests for endpoints**
  - Test authentication flow (login, token validation)
  - Test protected endpoints require valid tokens
  - Test API endpoints return correct data structures
  - Test error handling and status codes
  - Test CORS headers are present
  - Test rate limiting applies correctly

- [ ] **Step 3: Run tests and fix issues**
  - Run: `go test ./...`
  - Address any test failures

- [ ] **Step 4: Commit test suite**

## Task 5: Update JavaScript to Use Go Implementation

**Files:**
- Edit: `/home/deepak/Work/chitragupta/public/_worker.js`

- [ ] **Step 1: Replace implementation with Go wrapper**
  - Keep same export structure and initialization
  - Delegate to Go implementation via WebAssembly bridge
  - Or replace directly with Go-compiled version if build system supports it

- [ ] **Step 2: Ensure backward compatibility**
  - All existing API endpoints work unchanged
  - All existing imports and usages should work unchanged
  - No breaking changes to API contract

- [ ] **Step 3: Commit JavaScript update**

## Task 6: Build and Deploy

**Files:**
- None (build process)

- [ ] **Step 1: Build Go service for WebAssembly**
  ```bash
  GOOS=wasip1 GOARCH=wasm go build -o worker.wasm ./_worker_go.go
  ```

- [ ] **Step 2: Verify build produces valid WASM**
  - Check file exists and is valid WASM binary
  - Confirm size is reasonable (<1MB typically)

- [ ] **Step 3: Commit build artifacts if needed**
  - Or configure build system to compile on deploy

- [ ] **Step 4: Final commit**

## Deployment Notes

Since this is an upgrade to an existing service:
1. The Go implementation should be drop-in compatible
2. The service worker should initialize and handle requests identically
3. All existing API endpoints (`/api/*`) should work unchanged
4. Environment variable requirements remain the same
5. Security features (JWT validation, RBAC, rate limiting) must work identically

## Rollback Plan

If issues occur after deployment:
1. Revert _worker.js to original JavaScript implementation
2. Remove Go build artifacts
3. Redeploy previous version

## Files to Modify
- `/home/deepak/Work/chitragupta/public/_worker.js` - Update to use Go implementation
- `/home/deepak/Work/chitragupta/public/_worker_go.go` - New Go implementation
- `/home/deepak/Work/chitragupta/public/_worker_go_test.go` - Tests for Go implementation
