// Package service holds business logic that sits between HTTP handlers and
// the store layer: cache-then-DB orchestration, JWT issuance, rate limiting.
package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"github.com/provnak/atelier/internal/model"
	"github.com/provnak/atelier/internal/store"
)

const (
	// spaceConfigCacheTTL is how long a resolved space config stays cached
	// in Valkey before space-api re-fetches from Postgres.
	spaceConfigCacheTTL = 5 * time.Minute

	// sessionTokenTTL is how long an issued session token is valid for and
	// how long its record is kept in Valkey.
	sessionTokenTTL = 30 * time.Minute

	// sessionRateLimitWindow is the fixed window for session issuance rate
	// limiting, keyed per client IP.
	sessionRateLimitWindow = 1 * time.Minute

	// sessionRateLimitMax is the maximum number of session requests allowed
	// per IP within sessionRateLimitWindow.
	sessionRateLimitMax = 20
)

// ErrSessionRateLimited is returned by CreateSession when the caller's IP has
// exceeded the session issuance rate limit.
var ErrSessionRateLimited = errors.New("rate limit exceeded")

// productConfigPayload mirrors the shape stored in products.config JSONB:
// assetId, placement, interaction, and card — everything SPACE-SCHEMA.md
// expects on a resolved product entry beyond its stable identity fields.
type productConfigPayload struct {
	AssetID     string          `json:"assetId,omitempty"`
	Placement   json.RawMessage `json:"placement,omitempty"`
	Interaction json.RawMessage `json:"interaction,omitempty"`
	Card        json.RawMessage `json:"card,omitempty"`
}

// spaceConfigPayload mirrors the shape stored in spaces.config JSONB:
// everything SPACE-SCHEMA.md expects outside of meta/products, which
// space-api derives from the spaces row and the products table instead.
type spaceConfigPayload struct {
	Version     string          `json:"version"`
	Locale      string          `json:"locale"`
	Currency    string          `json:"currency"`
	Environment json.RawMessage `json:"environment"`
	Navigation  json.RawMessage `json:"navigation"`
	Analytics   json.RawMessage `json:"analytics"`
}

// SpaceService implements the business logic for the two core space-api
// endpoints: resolving a space's full config (cache-then-DB) and issuing
// anonymous session tokens.
type SpaceService struct {
	store            *store.SpaceStore
	cache            *redis.Client
	sessionJWTSecret []byte
}

// NewSpaceService constructs a SpaceService.
func NewSpaceService(spaceStore *store.SpaceStore, cache *redis.Client, sessionJWTSecret string) *SpaceService {
	return &SpaceService{
		store:            spaceStore,
		cache:            cache,
		sessionJWTSecret: []byte(sessionJWTSecret),
	}
}

// spaceConfigCacheKey is the Valkey key for a space's cached config, per the
// Valkey key schema: brand:{brandId}:space:{spaceId}:config.
func spaceConfigCacheKey(brandID, spaceID string) string {
	return fmt.Sprintf("brand:%s:space:%s:config", brandID, spaceID)
}

// spaceBrandPointerKey maps a spaceID to its brandID so that the brand
// namespaced cache key above can be looked up directly from the spaceID
// path param, without a DB round trip, once the space has been resolved at
// least once. It carries the same TTL as the config entry it points at.
func spaceBrandPointerKey(spaceID string) string {
	return fmt.Sprintf("space:%s:brand", spaceID)
}

// sessionTokenCacheKey is the Valkey key under which an issued session
// token is recorded.
func sessionTokenCacheKey(sessionID string) string {
	return fmt.Sprintf("session:%s:token", sessionID)
}

// sessionRateLimitKey is the Valkey key used to rate-limit session issuance
// per client IP.
func sessionRateLimitKey(ip string) string {
	return fmt.Sprintf("rate:session:%s", ip)
}

// GetSpaceConfig resolves the full config for a published space, checking
// Valkey first and falling back to Postgres on a miss. On a miss, the
// resolved config is written back to Valkey with a 5 minute TTL before
// being returned. Returns store.ErrSpaceNotFound if the space does not
// exist or is not published.
func (s *SpaceService) GetSpaceConfig(ctx context.Context, log zerolog.Logger, spaceID string) (*model.SpaceConfigResponse, error) {
	if cached, ok := s.getCachedSpaceConfig(ctx, log, spaceID); ok {
		return cached, nil
	}

	space, err := s.store.GetPublishedSpace(ctx, spaceID)
	if err != nil {
		if errors.Is(err, store.ErrSpaceNotFound) {
			return nil, err
		}
		log.Error().Err(err).Msg("failed to query published space")
		return nil, err
	}

	products, err := s.store.GetSpaceProducts(ctx, space.ID)
	if err != nil {
		log.Error().Err(err).Str("brand_id", space.BrandID).Msg("failed to query space products")
		return nil, err
	}

	resp, err := buildSpaceConfigResponse(space, products)
	if err != nil {
		log.Error().Err(err).Msg("failed to build space config response")
		return nil, err
	}

	if err := s.writeSpaceConfigCache(ctx, log, space.BrandID, spaceID, resp); err != nil {
		log.Error().Err(err).Msg("failed to write space config cache")
	}

	return resp, nil
}

// getCachedSpaceConfig looks up the brand pointer for spaceID and, if
// present, attempts to read the resolved config from Valkey. It returns
// ok=false on any miss or error so the caller falls back to Postgres; all
// outcomes are logged at debug level except unexpected cache errors, which
// are logged at error level.
func (s *SpaceService) getCachedSpaceConfig(ctx context.Context, log zerolog.Logger, spaceID string) (*model.SpaceConfigResponse, bool) {
	brandID, err := s.cache.Get(ctx, spaceBrandPointerKey(spaceID)).Result()
	if err != nil {
		log.Debug().Msg("space config cache miss")
		return nil, false
	}

	cacheKey := spaceConfigCacheKey(brandID, spaceID)
	cached, err := s.cache.Get(ctx, cacheKey).Result()
	if err != nil {
		if !errors.Is(err, redis.Nil) {
			log.Error().Err(err).Str("cache_key", cacheKey).Msg("valkey error reading space config cache")
		} else {
			log.Debug().Str("cache_key", cacheKey).Msg("space config cache miss")
		}
		return nil, false
	}

	var resp model.SpaceConfigResponse
	if err := json.Unmarshal([]byte(cached), &resp); err != nil {
		log.Error().Err(err).Str("cache_key", cacheKey).Msg("failed to decode cached space config")
		return nil, false
	}

	log.Debug().Str("cache_key", cacheKey).Msg("space config cache hit")
	return &resp, true
}

// writeSpaceConfigCache writes the resolved config to Valkey under the
// brand-namespaced key with a 5 minute TTL, and refreshes the spaceID ->
// brandID pointer used to reconstruct that key on subsequent requests.
func (s *SpaceService) writeSpaceConfigCache(ctx context.Context, log zerolog.Logger, brandID, spaceID string, resp *model.SpaceConfigResponse) error {
	payload, err := json.Marshal(resp)
	if err != nil {
		return fmt.Errorf("marshal space config for cache: %w", err)
	}

	cacheKey := spaceConfigCacheKey(brandID, spaceID)
	if err := s.cache.Set(ctx, cacheKey, payload, spaceConfigCacheTTL).Err(); err != nil {
		return fmt.Errorf("write space config cache: %w", err)
	}

	if err := s.cache.Set(ctx, spaceBrandPointerKey(spaceID), brandID, spaceConfigCacheTTL).Err(); err != nil {
		return fmt.Errorf("write space brand pointer cache: %w", err)
	}

	log.Debug().Str("cache_key", cacheKey).Msg("space config cache write")
	return nil
}

// buildSpaceConfigResponse merges the space row's config JSONB with its
// resolved active products into the SPACE-SCHEMA.md response shape.
func buildSpaceConfigResponse(space *model.Space, products []*model.Product) (*model.SpaceConfigResponse, error) {
	var payload spaceConfigPayload
	if len(space.Config) > 0 {
		if err := json.Unmarshal(space.Config, &payload); err != nil {
			return nil, fmt.Errorf("unmarshal space config: %w", err)
		}
	}

	version := payload.Version
	if version == "" {
		version = "1"
	}

	resp := &model.SpaceConfigResponse{
		Version: version,
		Meta: model.SpaceMeta{
			BrandID:  space.BrandID,
			SpaceID:  space.ID,
			Slug:     space.Slug,
			Name:     space.Name,
			Locale:   payload.Locale,
			Currency: payload.Currency,
		},
		Environment: payload.Environment,
		Navigation:  payload.Navigation,
		Analytics:   payload.Analytics,
		Products:    make([]model.ProductConfig, 0, len(products)),
	}

	for _, p := range products {
		var pc productConfigPayload
		if len(p.Config) > 0 {
			if err := json.Unmarshal(p.Config, &pc); err != nil {
				return nil, fmt.Errorf("unmarshal product %s config: %w", p.ID, err)
			}
		}

		resp.Products = append(resp.Products, model.ProductConfig{
			ID:          p.ID,
			Slug:        p.Slug,
			Name:        p.Name,
			AssetID:     pc.AssetID,
			Placement:   pc.Placement,
			Interaction: pc.Interaction,
			Card:        pc.Card,
		})
	}

	return resp, nil
}

// CreateSession issues an anonymous customer session token for a published
// space. It performs an existence check, enforces the per-IP rate limit,
// signs a JWT, and records the session in Valkey with a 30 minute TTL.
// Returns store.ErrSpaceNotFound if the space does not exist or is not
// published, and ErrSessionRateLimited if the caller's IP has exceeded the limit.
func (s *SpaceService) CreateSession(ctx context.Context, log zerolog.Logger, spaceID, clientIP string) (*model.SessionTokenResponse, error) {
	space, err := s.store.GetPublishedSpace(ctx, spaceID)
	if err != nil {
		if errors.Is(err, store.ErrSpaceNotFound) {
			return nil, err
		}
		log.Error().Err(err).Msg("failed to check space existence")
		return nil, err
	}

	allowed, err := s.checkRateLimit(ctx, clientIP)
	if err != nil {
		log.Error().Err(err).Str("client_ip", clientIP).Msg("failed to check session rate limit")
		return nil, err
	}
	if !allowed {
		log.Debug().Str("client_ip", clientIP).Msg("session rate limit exceeded")
		return nil, ErrSessionRateLimited
	}

	sessionID := uuid.NewString()
	now := time.Now()
	expiresAt := now.Add(sessionTokenTTL)

	claims := model.SessionClaims{
		SessionID: sessionID,
		SpaceID:   space.ID,
		BrandID:   space.BrandID,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(expiresAt),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(s.sessionJWTSecret)
	if err != nil {
		log.Error().Err(err).Msg("failed to sign session token")
		return nil, fmt.Errorf("sign session token: %w", err)
	}

	tokenKey := sessionTokenCacheKey(sessionID)
	if err := s.cache.Set(ctx, tokenKey, signed, sessionTokenTTL).Err(); err != nil {
		log.Error().Err(err).Str("session_id", sessionID).Msg("failed to store session token in valkey")
		return nil, fmt.Errorf("store session token: %w", err)
	}

	return &model.SessionTokenResponse{
		SessionToken: signed,
		ExpiresIn:    int(sessionTokenTTL.Seconds()),
	}, nil
}

// checkRateLimit increments the per-IP session counter for the current
// window and returns false once the caller has exceeded
// sessionRateLimitMax requests within sessionRateLimitWindow.
func (s *SpaceService) checkRateLimit(ctx context.Context, clientIP string) (bool, error) {
	key := sessionRateLimitKey(clientIP)

	count, err := s.cache.Incr(ctx, key).Result()
	if err != nil {
		return false, fmt.Errorf("incr rate limit counter: %w", err)
	}

	if count == 1 {
		if err := s.cache.Expire(ctx, key, sessionRateLimitWindow).Err(); err != nil {
			return false, fmt.Errorf("set rate limit ttl: %w", err)
		}
	}

	return count <= sessionRateLimitMax, nil
}
