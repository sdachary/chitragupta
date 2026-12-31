package utils

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"io"
	"math"
	"os"
	"strings"
)

const (
	CredentialKeyEnv     = "GST_CREDENTIALS_KEY"
	CredentialKeyPrevEnv = "GST_CREDENTIALS_KEY_PREV"
)

// ToPaise converts rupees to paise
func ToPaise(amount float64) int64 {
	return int64(math.Round(amount * 100))
}

// FromPaise converts paise to rupees
func FromPaise(paise int64) float64 {
	return float64(paise) / 100.0
}

// base64Encode encodes bytes to base64 string
func base64Encode(bytes []byte) string {
	return base64.StdEncoding.EncodeToString(bytes)
}

// base64Decode decodes base64 string to bytes
func base64Decode(text string) ([]byte, error) {
	return base64.StdEncoding.DecodeString(text)
}

// importAESKey imports an AES key from base64-encoded string
func importAESKey(raw, name string) ([]byte, error) {
	bytes, err := base64Decode(strings.TrimSpace(raw))
	if err != nil {
		return nil, fmt.Errorf("CONFIG_ERROR: %s must be base64-encoded", name)
	}

	if len(bytes) != 32 {
		return nil, fmt.Errorf("CONFIG_ERROR: %s must be 32 bytes, base64-encoded", name)
	}

	return bytes, nil
}

// getPrimaryKey gets the primary encryption key
func getPrimaryKey() ([]byte, error) {
	raw := strings.TrimSpace(os.Getenv(CredentialKeyEnv))
	if raw == "" {
		return nil, fmt.Errorf("CONFIG_ERROR: %s is required to store GST portal credentials", CredentialKeyEnv)
	}

	return importAESKey(raw, CredentialKeyEnv)
}

// getDecryptKeys gets all keys for decryption (primary + previous)
func getDecryptKeys() ([][]byte, error) {
	keys := [][]byte{}

	// Primary key
	primary := strings.TrimSpace(os.Getenv(CredentialKeyEnv))
	if primary == "" {
		return nil, fmt.Errorf("CONFIG_ERROR: %s is required to store GST portal credentials", CredentialKeyEnv)
	}
	primaryKey, err := importAESKey(primary, CredentialKeyEnv)
	if err != nil {
		return nil, err
	}
	keys = append(keys, primaryKey)

	// Previous keys
	prev := strings.TrimSpace(os.Getenv(CredentialKeyPrevEnv))
	if prev != "" {
		parts := strings.Split(prev, ",")
		for i, part := range parts {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			key, err := importAESKey(part, fmt.Sprintf("%s[%d]", CredentialKeyPrevEnv, i))
			if err != nil {
				return nil, err
			}
			keys = append(keys, key)
		}
	}

	return keys, nil
}

// EncryptSecret encrypts a secret using AES-256-GCM
// Returns sealed format: "v1.<iv>.<ciphertext>"
func EncryptSecret(plaintext string) (string, error) {
	key, err := getPrimaryKey()
	if err != nil {
		return "", err
	}

	// Create AES cipher
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}

	// Create GCM
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}

	// Generate random IV
	iv := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, iv); err != nil {
		return "", err
	}

	// Encrypt
	ciphertext := gcm.Seal(nil, iv, []byte(plaintext), nil)

	// Return sealed format
	return fmt.Sprintf("v1.%s.%s", base64Encode(iv), base64Encode(ciphertext)), nil
}

// DecryptSecret decrypts a secret sealed by EncryptSecret
// Tries primary key first, then previous keys
func DecryptSecret(sealed string) (string, error) {
	parts := strings.Split(sealed, ".")
	if len(parts) != 3 || parts[0] != "v1" {
		return "", fmt.Errorf("CONFIG_ERROR: the stored GST credential was written in an unknown format")
	}

	iv, err := base64Decode(parts[1])
	if err != nil {
		return "", fmt.Errorf("CONFIG_ERROR: invalid IV format")
	}

	ciphertext, err := base64Decode(parts[2])
	if err != nil {
		return "", fmt.Errorf("CONFIG_ERROR: invalid ciphertext format")
	}

	// Try all keys
	keys, err := getDecryptKeys()
	if err != nil {
		return "", err
	}

	var lastErr error
	for _, key := range keys {
		block, err := aes.NewCipher(key)
		if err != nil {
			lastErr = err
			continue
		}

		gcm, err := cipher.NewGCM(block)
		if err != nil {
			lastErr = err
			continue
		}

		plaintext, err := gcm.Open(nil, iv, ciphertext, nil)
		if err != nil {
			lastErr = err
			continue
		}

		return string(plaintext), nil
	}

	if lastErr != nil {
		return "", fmt.Errorf("CONFIG_ERROR: could not decrypt the stored GST credential: %w", lastErr)
	}

	return "", fmt.Errorf("CONFIG_ERROR: could not decrypt the stored GST credential")
}