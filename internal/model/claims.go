package model

import "github.com/golang-jwt/jwt/v5"

// AccessClaims are the JWT claims carried by a brand admin access token.
// brand_id is the only trusted source of brand identity for every
// downstream brand-api handler — never the request body or URL params.
type AccessClaims struct {
	BrandID string `json:"brand_id"`
	UserID  string `json:"user_id"`
	Role    string `json:"role"`
	jwt.RegisteredClaims
}

// RefreshClaims are the JWT claims carried by a brand admin refresh token.
// TokenID identifies the corresponding Valkey session-existence key, so a
// single refresh token can be revoked (logout) without invalidating others.
// Role is carried so /auth/refresh can issue a new access token without an
// extra database round trip.
type RefreshClaims struct {
	BrandID string `json:"brand_id"`
	UserID  string `json:"user_id"`
	Role    string `json:"role"`
	TokenID string `json:"token_id"`
	jwt.RegisteredClaims
}
