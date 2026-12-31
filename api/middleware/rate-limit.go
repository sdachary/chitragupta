package middleware

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"chitragupta/api/utils"
)

const (
	MaxKeys      = 10000
	DefaultLimit = 100
	DefaultWindow = 60 // seconds
)

// Counter represents a rate limit counter
type Counter struct {
	Window int64 `json:"window"`
	Count  int   `json:"count"`
}

// RateLimitResult represents the result of a rate limit check
type RateLimitResult struct {
	Allowed   bool `json:"allowed"`
	Remaining int  `json:"remaining"`
}

// TierLimits maps subscription tiers to request limits
var TierLimits = map[string]int{
	"FREE": 100,
	"PAID": 500,
}

// rateLimiter holds the in-memory counters
type rateLimiter struct {
	mu       sync.Mutex
	counters map[string]*Counter
}

// newRateLimiter creates a new rate limiter
func newRateLimiter() *rateLimiter {
	return &rateLimiter{
		counters: make(map[string]*Counter),
	}
}

// globalRateLimiter is the global rate limiter instance
var globalRateLimiter = newRateLimiter()

// AllowLocal checks rate limit using in-memory counters
func (rl *rateLimiter) AllowLocal(key string, limit int, windowMs int64) RateLimitResult {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	window := time.Now().UnixNano() / windowMs
	entry, exists := rl.counters[key]

	var count int
	fresh := !exists || entry.Window != window

	if fresh {
		count = 1
		rl.counters[key] = &Counter{Window: window, Count: count}
		rl.prune(window)
	} else {
		entry.Count++
		count = entry.Count
	}

	remaining := limit - count
	if remaining < 0 {
		remaining = 0
	}

	return RateLimitResult{
		Allowed:   count <= limit,
		Remaining: remaining,
	}
}

// prune removes old counters to prevent memory leaks
func (rl *rateLimiter) prune(currentWindow int64) {
	if len(rl.counters) <= MaxKeys {
		return
	}

	for key, entry := range rl.counters {
		if entry.Window != currentWindow {
			delete(rl.counters, key)
		}
	}

	// If still too many, clear all
	if len(rl.counters) > MaxKeys {
		rl.counters = make(map[string]*Counter)
	}
}

// Allow checks rate limit using Durable Object or local fallback
func Allow(key string, limit int, windowMs int64) RateLimitResult {
	// In a real implementation, this would check the Durable Object binding
	// For now, just use local fallback
	return globalRateLimiter.AllowLocal(key, limit, windowMs)
}

// RateLimitMiddleware creates IP-based rate limiting middleware
func RateLimitMiddleware(maxRequests, windowSeconds int, next http.HandlerFunc) http.HandlerFunc {
	if maxRequests <= 0 {
		maxRequests = DefaultLimit
	}
	if windowSeconds <= 0 {
		windowSeconds = DefaultWindow
	}

	return func(w http.ResponseWriter, r *http.Request) {
		// Get IP from headers
		key := r.Header.Get("CF-Connecting-IP")
		if key == "" {
			key = r.Header.Get("X-Forwarded-For")
		}
		if key == "" {
			key = "unknown"
		}

		windowMs := int64(windowSeconds * 1000)
		result := Allow("ip:"+key, maxRequests, windowMs)

		if !result.Allowed {
			retryAfter := windowSeconds - int(time.Now().Unix()%int64(windowSeconds))
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			utils.ErrorResponse(w, "RATE_LIMITED", utils.ErrorDetails{Message: "Too many requests"})
			return
		}

		w.Header().Set("X-RateLimit-Limit", strconv.Itoa(maxRequests))
		w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(result.Remaining))
		next(w, r)
	}
}

// OrgRateLimitMiddleware creates organization-based rate limiting middleware
func OrgRateLimitMiddleware(windowSeconds int, next http.HandlerFunc) http.HandlerFunc {
	if windowSeconds <= 0 {
		windowSeconds = DefaultWindow
	}

	return func(w http.ResponseWriter, r *http.Request) {
		orgID := GetOrganizationID(r.Context())
		if orgID == "" {
			next(w, r)
			return
		}

		// Get organization tier
		org := GetOrganization(r.Context())
		tier := org.SubscriptionTier
		if tier == "" {
			tier = "FREE"
		}

		orgMaxRequests := TierLimits[tier]
		if orgMaxRequests == 0 {
			orgMaxRequests = TierLimits["FREE"]
		}

		windowMs := int64(windowSeconds * 1000)
		result := Allow("org:"+orgID, orgMaxRequests, windowMs)

		if !result.Allowed {
			retryAfter := windowSeconds - int(time.Now().Unix()%int64(windowSeconds))
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			utils.ErrorResponse(w, "RATE_LIMITED", utils.ErrorDetails{Message: "Too many requests"})
			return
		}

		w.Header().Set("X-Org-RateLimit-Limit", strconv.Itoa(orgMaxRequests))
		w.Header().Set("X-Org-RateLimit-Remaining", strconv.Itoa(result.Remaining))
		next(w, r)
	}
}