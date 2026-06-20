// Package service holds business logic that sits between HTTP handlers
// and the store layer.
package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"

	"github.com/provnak/atelier/internal/model"
	"github.com/provnak/atelier/internal/store"
)

const (
	// AccessTokenTTL is how long an issued access token remains valid.
	AccessTokenTTL = 1 * time.Hour
	// RefreshTokenTTL is how long an issued refresh token — and its
	// corresponding Valkey session-existence key — remains valid.
	RefreshTokenTTL = 7 * 24 * time.Hour
	// loginRateLimitMax is the maximum number of login attempts allowed
	// per IP within loginRateLimitWindow.
	loginRateLimitMax = 5
	// loginRateLimitWindow is the sliding window for the login rate limit.
	loginRateLimitWindow = 15 * time.Minute
)

// ErrInvalidCredentials is returned for both "email not found" and "wrong
// password" so the handler can return an identical 401 response in either
// case — never leak which one occurred.
var ErrInvalidCredentials = errors.New("invalid credentials")

// ErrRateLimited is returned when an IP has exceeded the login rate limit.
var ErrRateLimited = errors.New("rate limited")

// ErrInvalidToken is returned for any refresh/access token validation
// failure: bad signature, expired, malformed claims, or a revoked
// (missing from Valkey) refresh token.
var ErrInvalidToken = errors.New("invalid or expired token")

// LoginResult is returned by Login on success.
type LoginResult struct {
	AccessToken  string
	RefreshToken string
	ExpiresIn    int
}

// RefreshResult is returned by Refresh on success.
type RefreshResult struct {
	AccessToken string
	ExpiresIn   int
}

// AuthService implements brand admin login, refresh, and logout.
type AuthService struct {
	store     *store.AuthStore
	valkey    *redis.Client
	jwtSecret string
}

// NewAuthService builds an AuthService.
func NewAuthService(authStore *store.AuthStore, valkey *redis.Client, jwtSecret string) *AuthService {
	return &AuthService{store: authStore, valkey: valkey, jwtSecret: jwtSecret}
}

// CheckRateLimit reports whether ip is currently over the login rate
// limit, without modifying the counter. Called at the start of every
// /auth/login request, before any credential check, per the task spec
// ("check rate limit ... return 429 if exceeded").
func (s *AuthService) CheckRateLimit(ctx context.Context, ip string) error {
	count, err := s.valkey.Get(ctx, rateLimitKey(ip)).Int64()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return nil
		}
		return fmt.Errorf("read login rate limit counter: %w", err)
	}

	if count >= loginRateLimitMax {
		return ErrRateLimited
	}

	return nil
}

// IncrementRateLimit increments the per-IP failed-login counter in
// Valkey, creating it with a 15-minute expiry on first use. Per the task
// spec, this is only called after a failed login attempt (unknown email
// or wrong password) — not on success.
func (s *AuthService) IncrementRateLimit(ctx context.Context, ip string) error {
	key := rateLimitKey(ip)

	count, err := s.valkey.Incr(ctx, key).Result()
	if err != nil {
		return fmt.Errorf("increment login rate limit counter: %w", err)
	}

	if count == 1 {
		if err := s.valkey.Expire(ctx, key, loginRateLimitWindow).Err(); err != nil {
			return fmt.Errorf("set login rate limit expiry: %w", err)
		}
	}

	return nil
}

// Login verifies credentials and, on success, issues a new access/refresh
// token pair. email/password come directly from the request body. On
// failure (unknown email or wrong password) it increments the per-IP
// rate limit counter before returning ErrInvalidCredentials, per the
// task spec — successful logins never count against the limit.
func (s *AuthService) Login(ctx context.Context, ip, email, password string) (*LoginResult, error) {
	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, store.ErrUserNotFound) {
			if incErr := s.IncrementRateLimit(ctx, ip); incErr != nil {
				return nil, incErr
			}
			return nil, ErrInvalidCredentials
		}
		return nil, fmt.Errorf("look up brand user: %w", err)
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)); err != nil {
		if incErr := s.IncrementRateLimit(ctx, ip); incErr != nil {
			return nil, incErr
		}
		return nil, ErrInvalidCredentials
	}

	tokenID := uuid.NewString()

	accessToken, err := s.signAccessToken(user.BrandID, user.ID, user.Role)
	if err != nil {
		return nil, fmt.Errorf("sign access token: %w", err)
	}

	refreshToken, err := s.signRefreshToken(user.BrandID, user.ID, user.Role, tokenID)
	if err != nil {
		return nil, fmt.Errorf("sign refresh token: %w", err)
	}

	if err := s.valkey.Set(ctx, sessionKey(user.BrandID, tokenID), "1", RefreshTokenTTL).Err(); err != nil {
		return nil, fmt.Errorf("store refresh session: %w", err)
	}

	if err := s.store.UpdateLastLogin(ctx, user.ID); err != nil {
		return nil, fmt.Errorf("update last login: %w", err)
	}

	return &LoginResult{
		AccessToken:  accessToken,
		RefreshToken: refreshToken,
		ExpiresIn:    int(AccessTokenTTL.Seconds()),
	}, nil
}

// Refresh validates a refresh token, confirms its session has not been
// revoked, and issues a new access token.
func (s *AuthService) Refresh(ctx context.Context, refreshToken string) (*RefreshResult, error) {
	claims := &model.RefreshClaims{}

	token, err := jwt.ParseWithClaims(refreshToken, claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, ErrInvalidToken
		}
		return []byte(s.jwtSecret), nil
	})
	if err != nil || !token.Valid {
		return nil, ErrInvalidToken
	}

	if claims.BrandID == "" || claims.UserID == "" || claims.TokenID == "" {
		return nil, ErrInvalidToken
	}

	exists, err := s.valkey.Exists(ctx, sessionKey(claims.BrandID, claims.TokenID)).Result()
	if err != nil {
		return nil, fmt.Errorf("check refresh session: %w", err)
	}
	if exists == 0 {
		return nil, ErrInvalidToken
	}

	accessToken, err := s.signAccessToken(claims.BrandID, claims.UserID, claims.Role)
	if err != nil {
		return nil, fmt.Errorf("sign access token: %w", err)
	}

	return &RefreshResult{
		AccessToken: accessToken,
		ExpiresIn:   int(AccessTokenTTL.Seconds()),
	}, nil
}

// Logout revokes a refresh token's session by validating the refresh
// token and deleting its Valkey existence key. brandID is the
// authenticated caller's brand (from the access token's JWT claim, set by
// BrandAuth) and is compared against the refresh token's own brand_id
// claim so one brand's access token can never revoke another brand's
// session.
func (s *AuthService) Logout(ctx context.Context, brandID, refreshToken string) error {
	claims := &model.RefreshClaims{}

	token, err := jwt.ParseWithClaims(refreshToken, claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, ErrInvalidToken
		}
		return []byte(s.jwtSecret), nil
	})
	if err != nil || !token.Valid {
		return ErrInvalidToken
	}

	if claims.BrandID == "" || claims.TokenID == "" || claims.BrandID != brandID {
		return ErrInvalidToken
	}

	if err := s.valkey.Del(ctx, sessionKey(claims.BrandID, claims.TokenID)).Err(); err != nil {
		return fmt.Errorf("delete refresh session: %w", err)
	}
	return nil
}

func (s *AuthService) signAccessToken(brandID, userID, role string) (string, error) {
	now := time.Now()
	claims := model.AccessClaims{
		BrandID: brandID,
		UserID:  userID,
		Role:    role,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(AccessTokenTTL)),
		},
	}

	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(s.jwtSecret))
}

func (s *AuthService) signRefreshToken(brandID, userID, role, tokenID string) (string, error) {
	now := time.Now()
	claims := model.RefreshClaims{
		BrandID: brandID,
		UserID:  userID,
		Role:    role,
		TokenID: tokenID,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(RefreshTokenTTL)),
		},
	}

	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(s.jwtSecret))
}

func rateLimitKey(ip string) string {
	return "rate:login:" + ip
}

func sessionKey(brandID, tokenID string) string {
	return "brand:" + brandID + ":session:" + tokenID
}
