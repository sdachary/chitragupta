package utils

import (
	"encoding/json"
	"sync"
	"time"
)

// CacheEntry represents a cached item
type CacheEntry struct {
	Data      interface{}
	ExpiresAt time.Time
}

// CacheService provides caching functionality
type CacheService struct {
	mu    sync.RWMutex
	cache map[string]CacheEntry
}

// NewCacheService creates a new cache service
func NewCacheService() *CacheService {
	return &CacheService{
		cache: make(map[string]CacheEntry),
	}
}

// Get retrieves a value from the cache
func (cs *CacheService) Get(key string) (interface{}, bool) {
	cs.mu.RLock()
	defer cs.mu.RUnlock()

	entry, exists := cs.cache[key]
	if !exists {
		return nil, false
	}

	// Check if expired
	if time.Now().After(entry.ExpiresAt) {
		delete(cs.cache, key)
		return nil, false
	}

	return entry.Data, true
}

// Set stores a value in the cache
func (cs *CacheService) Set(key string, data interface{}, ttlSeconds int) {
	cs.mu.Lock()
	defer cs.mu.Unlock()

	expiresAt := time.Now().Add(time.Duration(ttlSeconds) * time.Second)
	cs.cache[key] = CacheEntry{
		Data:      data,
		ExpiresAt: expiresAt,
	}
}

// Delete removes a value from the cache
func (cs *CacheService) Delete(key string) {
	cs.mu.Lock()
	defer cs.mu.Unlock()

	delete(cs.cache, key)
}

// Clear removes all values from the cache
func (cs *CacheService) Clear() {
	cs.mu.Lock()
	defer cs.mu.Unlock()

	cs.cache = make(map[string]CacheEntry)
}

// Cleanup removes expired entries from the cache
func (cs *CacheService) Cleanup() {
	cs.mu.Lock()
	defer cs.mu.Unlock()

	now := time.Now()
	for key, entry := range cs.cache {
		if now.After(entry.ExpiresAt) {
			delete(cs.cache, key)
		}
	}
}

// Global cache service instance
var globalCache = NewCacheService()

// CacheGet retrieves a value from the global cache
func CacheGet(key string) (interface{}, bool) {
	return globalCache.Get(key)
}

// CacheSet stores a value in the global cache
func CacheSet(key string, data interface{}, ttlSeconds int) {
	globalCache.Set(key, data, ttlSeconds)
}

// CacheDelete removes a value from the global cache
func CacheDelete(key string) {
	globalCache.Delete(key)
}

// CacheClear removes all values from the global cache
func CacheClear() {
	globalCache.Clear()
}

// CacheCleanup removes expired entries from the global cache
func CacheCleanup() {
	globalCache.Cleanup()
}

// CacheGetJSON retrieves and unmarshals a JSON value from the cache
func CacheGetJSON(key string, v interface{}) bool {
	data, exists := CacheGet(key)
	if !exists {
		return false
	}

	jsonData, err := json.Marshal(data)
	if err != nil {
		return false
	}

	return json.Unmarshal(jsonData, v) == nil
}

// CacheSetJSON marshals and stores a JSON value in the cache
func CacheSetJSON(key string, v interface{}, ttlSeconds int) error {
	jsonData, err := json.Marshal(v)
	if err != nil {
		return err
	}

	var data interface{}
	if err := json.Unmarshal(jsonData, &data); err != nil {
		return err
	}

	CacheSet(key, data, ttlSeconds)
	return nil
}