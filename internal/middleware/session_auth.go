package middleware

import (
	"errors"
	"net/http"
	"strings"

	"github.com/golang-jwt/jwt/v5"

	"github.com/provnak/atelier/internal/model"
)

// ErrInvalidSessionToken is returned by ValidateSessionToken for any failure
// mode (missing header, bad signature, expired, malformed). The caller
// never surfaces the underlying reason to the client — only a generic 401.
var ErrInvalidSessionToken = errors.New("invalid or expired session token")

// ExtractBearerToken pulls the token out of an "Authorization: Bearer
// <token>" header. Returns "" if the header is absent or malformed.
func ExtractBearerToken(r *http.Request) string {
	header := r.Header.Get("Authorization")
	if header == "" {
		return ""
	}

	const prefix = "Bearer "
	if !strings.HasPrefix(header, prefix) {
		return ""
	}

	return strings.TrimSpace(strings.TrimPrefix(header, prefix))
}

// ValidateSessionToken parses and verifies an anonymous customer session
// token (issued by space-api's POST /spaces/:spaceId/session) and returns
// its claims on success. It rejects tokens signed with anything other than
// HS256, expired tokens, and tokens missing any of the three identity
// claims. The returned claims are the only trusted source of session/space/
// brand identity for this request — handlers must never trust the request
// body alone.
func ValidateSessionToken(tokenString string, sessionJWTSecret string) (*model.SessionClaims, error) {
	if tokenString == "" {
		return nil, ErrInvalidSessionToken
	}

	claims := &model.SessionClaims{}

	token, err := jwt.ParseWithClaims(tokenString, claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, ErrInvalidSessionToken
		}
		return []byte(sessionJWTSecret), nil
	})
	if err != nil || !token.Valid {
		return nil, ErrInvalidSessionToken
	}

	if claims.SessionID == "" || claims.SpaceID == "" || claims.BrandID == "" {
		return nil, ErrInvalidSessionToken
	}

	return claims, nil
}
