// Package service holds business logic that sits between HTTP handlers and
// the store layer.
package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"github.com/provnak/atelier/internal/model"
	"github.com/provnak/atelier/internal/store"
)

const (
	// uploadRateLimitMax is the maximum number of uploads allowed per brand
	// within uploadRateLimitWindow, per the task spec.
	uploadRateLimitMax = 10

	// uploadRateLimitWindow is the fixed window for the upload rate limit.
	uploadRateLimitWindow = 1 * time.Hour

	// presignedURLTTL is how long a freshly generated presigned URL remains
	// valid (1 hour), per asset-service.md.
	presignedURLTTL = 1 * time.Hour

	// presignedURLCacheTTL is how long a presigned URL is cached in Valkey
	// (55 minutes — slightly shorter than presignedURLTTL to prevent
	// serving a URL that is about to expire), per asset-pipeline.md.
	presignedURLCacheTTL = 55 * time.Minute
)

// ErrUploadRateLimited is returned by CheckUploadRateLimit when a brand has
// exceeded the upload rate limit.
var ErrUploadRateLimited = errors.New("upload rate limit exceeded")

// ErrInvalidLOD is returned when the requested lod query param is not 0, 1,
// or 2.
var ErrInvalidLOD = errors.New("invalid lod parameter")

// ErrLODNotReady is returned when the requested LOD variant has not been
// generated yet (or the asset does not exist).
var ErrLODNotReady = errors.New("lod not ready")

// UploadParams are the validated inputs to Upload.
type UploadParams struct {
	BrandID   string
	ProductID *string
	Filename  string
	Data      []byte
}

// AssetService implements the business logic for asset upload, status
// polling, and presigned URL issuance.
type AssetService struct {
	store    *store.AssetStore
	r2       *store.R2Client
	valkey   *redis.Client
	lodQueue *LODQueue
}

// NewAssetService constructs an AssetService.
func NewAssetService(assetStore *store.AssetStore, r2 *store.R2Client, valkey *redis.Client, lodQueue *LODQueue) *AssetService {
	return &AssetService{store: assetStore, r2: r2, valkey: valkey, lodQueue: lodQueue}
}

// CheckUploadRateLimit increments the per-brand upload counter in Valkey
// and returns ErrUploadRateLimited once the brand has exceeded
// uploadRateLimitMax uploads within uploadRateLimitWindow. The counter is
// incremented unconditionally on every call (i.e. every upload attempt
// counts toward the limit, including ones later rejected for being
// malformed) — this matches the task spec's "check rate limit" step, which
// runs before multipart parsing or validation.
func (s *AssetService) CheckUploadRateLimit(ctx context.Context, brandID string) error {
	key := uploadRateLimitKey(brandID)

	count, err := s.valkey.Incr(ctx, key).Result()
	if err != nil {
		return fmt.Errorf("incr upload rate limit counter: %w", err)
	}

	if count == 1 {
		if err := s.valkey.Expire(ctx, key, uploadRateLimitWindow).Err(); err != nil {
			return fmt.Errorf("set upload rate limit ttl: %w", err)
		}
	}

	if count > uploadRateLimitMax {
		return ErrUploadRateLimited
	}

	return nil
}

// Upload validates the GLB, stores the original in R2, writes the assets
// row with status='processing', and enqueues a LOD job. Returns the new
// asset's id.
func (s *AssetService) Upload(ctx context.Context, log zerolog.Logger, p UploadParams) (string, error) {
	if err := ValidateGLB(p.Data); err != nil {
		return "", err
	}

	assetID := uuid.NewString()
	r2Key := originalR2Key(p.BrandID, assetID)

	if err := s.r2.PutObject(ctx, r2Key, p.Data, "model/gltf-binary"); err != nil {
		log.Error().Err(err).Str("asset_id", assetID).Msg("failed to upload original GLB to R2")
		return "", fmt.Errorf("upload original to r2: %w", err)
	}

	err := s.store.CreateAsset(ctx, store.CreateAssetParams{
		ID:        assetID,
		BrandID:   p.BrandID,
		ProductID: p.ProductID,
		Filename:  p.Filename,
		R2Key:     r2Key,
		SizeBytes: int64(len(p.Data)),
	})
	if err != nil {
		log.Error().Err(err).Str("asset_id", assetID).Msg("failed to write asset row")
		return "", fmt.Errorf("create asset row: %w", err)
	}

	// Enqueue the LOD job, fire-and-forget. T006 will add the worker pool
	// that drains this queue; see lod_queue.go for the full explanation of
	// this task's scope boundary.
	s.lodQueue.Enqueue(LODJob{AssetID: assetID, BrandID: p.BrandID, R2Key: r2Key})

	return assetID, nil
}

// GetStatus returns the brand-scoped status of an asset, deriving each
// LOD's ready/pending state from whether its r2_key_lodN column is
// populated.
func (s *AssetService) GetStatus(ctx context.Context, brandID, assetID string) (*model.StatusResponse, error) {
	asset, err := s.store.GetAssetByBrand(ctx, brandID, assetID)
	if err != nil {
		return nil, err
	}

	return &model.StatusResponse{
		AssetID: asset.ID,
		Status:  asset.Status,
		LOD: model.LODStatus{
			LOD0: lodStatusLabel(asset.R2KeyLOD0),
			LOD1: lodStatusLabel(asset.R2KeyLOD1),
			LOD2: lodStatusLabel(asset.R2KeyLOD2),
		},
		ErrorMessage: asset.ErrorMsg,
	}, nil
}

// GetPresignedURL resolves the requested LOD's presigned R2 URL, serving
// from the Valkey cache when present and generating + caching a fresh one
// on a miss. lod must be 0, 1, or 2 (validated by the caller). Returns
// ErrLODNotReady if the asset does not exist or the requested LOD's R2 key
// column is not yet populated.
func (s *AssetService) GetPresignedURL(ctx context.Context, log zerolog.Logger, assetID string, lod int) (*model.PresignedURLResponse, error) {
	asset, err := s.store.GetAssetByID(ctx, assetID)
	if err != nil {
		if errors.Is(err, store.ErrAssetNotFound) {
			return nil, ErrLODNotReady
		}
		return nil, fmt.Errorf("look up asset: %w", err)
	}

	lodKey := lodColumnValue(asset, lod)
	if lodKey == nil || *lodKey == "" {
		return nil, ErrLODNotReady
	}

	cacheKey := presignedURLCacheKey(asset.BrandID, assetID, lod)

	if cached, err := s.valkey.Get(ctx, cacheKey).Result(); err == nil {
		return &model.PresignedURLResponse{URL: cached, ExpiresIn: int(presignedURLTTL.Seconds())}, nil
	} else if !errors.Is(err, redis.Nil) {
		log.Error().Err(err).Str("asset_id", assetID).Msg("valkey error reading presigned url cache")
	}

	url, err := s.r2.PresignGetObject(ctx, *lodKey, presignedURLTTL)
	if err != nil {
		log.Error().Err(err).Str("asset_id", assetID).Msg("failed to generate presigned url")
		return nil, fmt.Errorf("generate presigned url: %w", err)
	}

	if err := s.valkey.Set(ctx, cacheKey, url, presignedURLCacheTTL).Err(); err != nil {
		log.Error().Err(err).Str("asset_id", assetID).Msg("failed to cache presigned url")
	}

	return &model.PresignedURLResponse{URL: url, ExpiresIn: int(presignedURLTTL.Seconds())}, nil
}

// lodColumnValue returns the asset's r2_key_lodN pointer for the given lod
// level (0, 1, or 2).
func lodColumnValue(asset *model.Asset, lod int) *string {
	switch lod {
	case 0:
		return asset.R2KeyLOD0
	case 1:
		return asset.R2KeyLOD1
	case 2:
		return asset.R2KeyLOD2
	default:
		return nil
	}
}

// lodStatusLabel returns "ready" if the given r2_key_lodN column pointer is
// populated, "pending" otherwise.
func lodStatusLabel(key *string) string {
	if key != nil && *key != "" {
		return "ready"
	}
	return "pending"
}

// originalR2Key builds the R2 key for an original upload, per the
// mandatory brands/{brandId}/ prefix.
func originalR2Key(brandID, assetID string) string {
	return fmt.Sprintf("brands/%s/originals/%s.glb", brandID, assetID)
}

// uploadRateLimitKey is the Valkey key used to rate-limit uploads per
// brand, per the task spec: brand:{brandId}:rate:upload.
func uploadRateLimitKey(brandID string) string {
	return fmt.Sprintf("brand:%s:rate:upload", brandID)
}

// presignedURLCacheKey is the Valkey key under which a presigned URL is
// cached, per asset-pipeline.md: brand:{brandId}:asset:{assetId}:lod{n}:url.
func presignedURLCacheKey(brandID, assetID string, lod int) string {
	return fmt.Sprintf("brand:%s:asset:%s:lod%d:url", brandID, assetID, lod)
}
