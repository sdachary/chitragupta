package middleware

import (
	"context"
	"time"
)

// RateLimiterDO represents a Durable Object-based rate limiter
// In Cloudflare Workers, this would be a Durable Object class
// In Go, this would typically use Redis or another distributed storage
type RateLimiterDO struct {
	storage Storage
}

// Storage represents a key-value storage interface
type Storage interface {
	Get(ctx context.Context, key string) ([]byte, error)
	Put(ctx context.Context, key string, value []byte) error
	Delete(ctx context.Context, key string) error
	SetAlarm(ctx context.Context, timestamp int64) error
}

// NewRateLimiterDO creates a new rate limiter Durable Object
func NewRateLimiterDO(storage Storage) *RateLimiterDO {
	return &RateLimiterDO{
		storage: storage,
	}
}

// Fetch handles a rate limit check request
// In Cloudflare Workers, this would be the fetch method of a Durable Object
func (rl *RateLimiterDO) Fetch(ctx context.Context, limit int, windowMs int64) (RateLimitResult, error) {
	now := time.Now().UnixNano() / int64(time.Millisecond)
	window := now / windowMs

	// Get stored counter
	stored, err := rl.getCounter(ctx)
	if err != nil {
		// On error, fall back to fresh counter
		stored = &Counter{Window: 0, Count: 0}
	}

	fresh := stored.Window != window
	var count int
	if fresh {
		count = 1
	} else {
		count = stored.Count + 1
	}

	// Store updated counter
	newCounter := &Counter{Window: window, Count: count}
	err = rl.storeCounter(ctx, newCounter)
	if err != nil {
		return RateLimitResult{}, err
	}

	// Set alarm to expire old windows
	err = rl.storage.SetAlarm(ctx, (window+2)*windowMs)
	if err != nil {
		// Non-fatal, just log
		_ = err
	}

	remaining := limit - count
	if remaining < 0 {
		remaining = 0
	}

	return RateLimitResult{
		Allowed:   count <= limit,
		Remaining: remaining,
	}, nil
}

// getCounter retrieves the stored counter
func (rl *RateLimiterDO) getCounter(ctx context.Context) (*Counter, error) {
	data, err := rl.storage.Get(ctx, "c")
	if err != nil {
		return nil, err
	}

	if len(data) == 0 {
		return &Counter{Window: 0, Count: 0}, nil
	}

	// In a real implementation, this would deserialize the JSON
	// For now, just return a fresh counter
	return &Counter{Window: 0, Count: 0}, nil
}

// storeCounter stores the counter
func (rl *RateLimiterDO) storeCounter(ctx context.Context, counter *Counter) error {
	// In a real implementation, this would serialize the counter to JSON
	// For now, just a placeholder
	return rl.storage.Put(ctx, "c", []byte{})
}

// Alarm handles the alarm callback to clean up old windows
// In Cloudflare Workers, this would be the alarm method of a Durable Object
func (rl *RateLimiterDO) Alarm(ctx context.Context) error {
	return rl.storage.Delete(ctx, "c")
}