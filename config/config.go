// Package config loads service configuration from environment variables.
package config

import (
	"os"
	"strconv"
)

// Config holds the environment-derived configuration shared by all
// Atelier Go services. Not every field is used by every service.
type Config struct {
	// Port is the HTTP port this service listens on.
	Port string

	// DatabaseURL is the pgBouncer connection string for PostgreSQL.
	DatabaseURL string

	// ValkeyURL is the connection string for the Valkey (Redis-compatible) instance.
	ValkeyURL string

	// R2Bucket is the Cloudflare R2 bucket name used for asset storage.
	R2Bucket string

	// R2AccountID is the Cloudflare account ID that owns the R2 bucket.
	R2AccountID string

	// R2AccessKeyID is the access key ID for R2 (S3-compatible) credentials.
	R2AccessKeyID string

	// R2SecretKey is the secret key for R2 (S3-compatible) credentials.
	R2SecretKey string

	// R2Endpoint is a dev-only override of the R2 base endpoint. When set,
	// it is used instead of deriving "https://{R2AccountID}.r2.cloudflarestorage.com",
	// which lets asset-service run against a local S3-compatible store
	// (e.g. MinIO) in development. Not part of the original asset-service
	// spec's env var list — leave unset in any real-R2 environment.
	R2Endpoint string

	// JWTSecret is the HS256 signing key used by brand-api.
	JWTSecret string

	// SessionJWTSecret is the HS256 signing key space-api uses to issue and
	// verify anonymous customer session tokens.
	SessionJWTSecret string

	// OTelExporterURL is the OpenTelemetry collector endpoint.
	OTelExporterURL string

	// LogLevel controls zerolog verbosity: debug | info | warn | error.
	LogLevel string

	// WorkerPoolSize is the goroutine pool size for event-ingress.
	WorkerPoolSize int

	// FlushIntervalSec is the batch flush interval (seconds) for event-ingress.
	FlushIntervalSec int

	// LODWorkerCount is the number of concurrent goroutines in
	// asset-service's LOD generation worker pool (default: 5), per
	// asset-service.md.
	LODWorkerCount int
}

// Load reads configuration from environment variables, applying sane
// defaults where a value is not set. defaultPort is used when PORT is unset.
func Load(defaultPort string) *Config {
	return &Config{
		Port:             getEnv("PORT", defaultPort),
		DatabaseURL:      getEnv("DATABASE_URL", ""),
		ValkeyURL:        getEnv("VALKEY_URL", ""),
		R2Bucket:         getEnv("R2_BUCKET", ""),
		R2AccountID:      getEnv("R2_ACCOUNT_ID", ""),
		R2AccessKeyID:    getEnv("R2_ACCESS_KEY_ID", ""),
		R2SecretKey:      getEnv("R2_SECRET_KEY", ""),
		R2Endpoint:       getEnv("R2_ENDPOINT", ""),
		JWTSecret:        getEnv("JWT_SECRET", ""),
		SessionJWTSecret: getEnv("SESSION_JWT_SECRET", ""),
		OTelExporterURL:  getEnv("OTEL_EXPORTER_URL", ""),
		LogLevel:         getEnv("LOG_LEVEL", "info"),
		WorkerPoolSize:   getEnvInt("WORKER_POOL_SIZE", 10),
		FlushIntervalSec: getEnvInt("FLUSH_INTERVAL_SEC", 30),
		LODWorkerCount:   getEnvInt("LOD_WORKER_COUNT", 5),
	}
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}
