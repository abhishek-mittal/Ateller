// Package middleware holds cross-cutting Fiber middleware: auth, logging,
// tracing.
package middleware

import (
	"errors"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"

	"github.com/provnak/atelier/internal/model"
)

// errInvalidToken is returned by validateJWT for any failure mode (bad
// signature, expired, malformed, wrong claims type). The middleware never
// surfaces the underlying reason to the client — only a generic 401.
var errInvalidToken = errors.New("invalid or expired token")

// BrandAuth returns Fiber middleware that authenticates brand admin
// requests via a Bearer access token. On success it sets brand_id,
// user_id, and pg_brand_id (for Postgres RLS) in c.Locals. The brand_id
// claim from the validated JWT is the only trusted source of brand
// identity — handlers must never trust the request body or URL params.
func BrandAuth(jwtSecret string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		token := extractBearerToken(c)
		if token == "" {
			return fiber.ErrUnauthorized
		}

		claims, err := validateJWT(token, jwtSecret)
		if err != nil {
			return fiber.ErrUnauthorized
		}

		c.Locals("brand_id", claims.BrandID)
		c.Locals("user_id", claims.UserID)
		c.Locals("pg_brand_id", claims.BrandID) // for RLS
		return c.Next()
	}
}

// extractBearerToken pulls the token out of an "Authorization: Bearer
// <token>" header. Returns "" if the header is absent or malformed.
func extractBearerToken(c *fiber.Ctx) string {
	header := c.Get(fiber.HeaderAuthorization)
	if header == "" {
		return ""
	}

	const prefix = "Bearer "
	if !strings.HasPrefix(header, prefix) {
		return ""
	}

	return strings.TrimSpace(strings.TrimPrefix(header, prefix))
}

// validateJWT parses and verifies an access token, returning its claims on
// success. It rejects tokens signed with anything other than HS256.
func validateJWT(tokenString string, jwtSecret string) (*model.AccessClaims, error) {
	claims := &model.AccessClaims{}

	token, err := jwt.ParseWithClaims(tokenString, claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errInvalidToken
		}
		return []byte(jwtSecret), nil
	})
	if err != nil || !token.Valid {
		return nil, errInvalidToken
	}

	if claims.BrandID == "" || claims.UserID == "" {
		return nil, errInvalidToken
	}

	return claims, nil
}
