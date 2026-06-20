package model

import "github.com/golang-jwt/jwt/v5"

// SessionClaims are the JWT claims for an anonymous customer session token
// issued by POST /spaces/:spaceId/session. Contains no PII — only the
// session id, the space/brand the session belongs to, and the standard
// issued-at/expiry timestamps.
type SessionClaims struct {
	SessionID string `json:"session_id"`
	SpaceID   string `json:"space_id"`
	BrandID   string `json:"brand_id"`
	jwt.RegisteredClaims
}
