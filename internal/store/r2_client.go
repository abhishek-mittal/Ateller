package store

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// R2Config holds the credentials and addressing details needed to talk to
// Cloudflare R2 (or, in local development, an S3-compatible stand-in such
// as MinIO — see Endpoint below).
type R2Config struct {
	// AccountID is the Cloudflare account ID that owns the R2 bucket. Used
	// to derive the default endpoint when Endpoint is not set. Irrelevant
	// once Endpoint is set explicitly, but always loaded from config so the
	// real-R2 code path (no override) stays spec-compliant.
	AccountID string

	// Endpoint, if non-empty, overrides the derived
	// "https://{AccountID}.r2.cloudflarestorage.com" endpoint. This is a
	// dev-only addition (not part of the original asset-service spec's env
	// var list) that lets the service run against a local S3-compatible
	// store (MinIO) instead of a real Cloudflare account. When unset, the
	// client behaves exactly as the spec describes.
	Endpoint string

	AccessKeyID string
	SecretKey   string
	Bucket      string
}

// R2Client wraps an AWS S3 SDK v2 client configured for Cloudflare R2's
// S3-compatible API. R2 (and the local MinIO stand-in used in dev) require
// path-style addressing rather than virtual-hosted-style.
type R2Client struct {
	client *s3.Client
	bucket string
}

// NewR2Client builds an R2Client from the given config. Path-style
// addressing is forced on, and credentials are supplied via a static
// credentials provider (no IMDS/SSO lookups — R2 and MinIO both use plain
// access key / secret key pairs).
func NewR2Client(cfg R2Config) (*R2Client, error) {
	if cfg.Bucket == "" {
		return nil, fmt.Errorf("r2 bucket is empty")
	}
	if cfg.AccessKeyID == "" || cfg.SecretKey == "" {
		return nil, fmt.Errorf("r2 credentials are empty")
	}

	endpoint := cfg.Endpoint
	if endpoint == "" {
		if cfg.AccountID == "" {
			return nil, fmt.Errorf("r2 account id is empty and no endpoint override was provided")
		}
		endpoint = fmt.Sprintf("https://%s.r2.cloudflarestorage.com", cfg.AccountID)
	}

	creds := credentials.NewStaticCredentialsProvider(cfg.AccessKeyID, cfg.SecretKey, "")

	client := s3.New(s3.Options{
		Region:       "auto",
		Credentials:  creds,
		BaseEndpoint: aws.String(endpoint),
		UsePathStyle: true,
	})

	return &R2Client{client: client, bucket: cfg.Bucket}, nil
}

// PutObject uploads data to the given key under the configured bucket.
func (r *R2Client) PutObject(ctx context.Context, key string, body []byte, contentType string) error {
	_, err := r.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(r.bucket),
		Key:         aws.String(key),
		Body:        bytes.NewReader(body),
		ContentType: aws.String(contentType),
	})
	if err != nil {
		return fmt.Errorf("r2 put object %q: %w", key, err)
	}
	return nil
}

// GetObject downloads the object at the given key and returns its full
// contents. Used by the LOD worker pool to fetch the original GLB from R2
// before running gltf-transform on it.
func (r *R2Client) GetObject(ctx context.Context, key string) ([]byte, error) {
	out, err := r.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(r.bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, fmt.Errorf("r2 get object %q: %w", key, err)
	}
	defer out.Body.Close()

	data, err := io.ReadAll(out.Body)
	if err != nil {
		return nil, fmt.Errorf("r2 read object body %q: %w", key, err)
	}

	return data, nil
}

// PresignGetObject returns a presigned GET URL for the given key, valid for
// the given duration.
func (r *R2Client) PresignGetObject(ctx context.Context, key string, expiry time.Duration) (string, error) {
	presignClient := s3.NewPresignClient(r.client)

	req, err := presignClient.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(r.bucket),
		Key:    aws.String(key),
	}, s3.WithPresignExpires(expiry))
	if err != nil {
		return "", fmt.Errorf("r2 presign get object %q: %w", key, err)
	}

	return req.URL, nil
}
