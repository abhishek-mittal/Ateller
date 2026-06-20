// Package handler holds HTTP handlers for brand-api.
package handler

import (
	"errors"
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"

	"github.com/provnak/atelier/internal/service"
)

// brandTracerName identifies this service's spans in OpenTelemetry.
const brandTracerName = "brand-api"

// genericCredentialsError is returned for both "email not found" and "wrong
// password" so the response never reveals which one occurred.
const genericCredentialsError = "invalid credentials"

// AuthHandler exposes the brand admin login/refresh/logout HTTP endpoints.
type AuthHandler struct {
	auth *service.AuthService
}

// NewAuthHandler builds an AuthHandler.
func NewAuthHandler(auth *service.AuthService) *AuthHandler {
	return &AuthHandler{auth: auth}
}

// loginRequest is the body for POST /auth/login.
type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// refreshRequest is the body for POST /auth/refresh and POST /auth/logout.
type refreshRequest struct {
	RefreshToken string `json:"refreshToken"`
}

// Login handles POST /auth/login. No auth required. Rate limited to 5
// attempts per 15 minutes per IP via Valkey. Returns the same 401 message
// for an unknown email and a wrong password, to avoid email enumeration.
func (h *AuthHandler) Login(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(brandTracerName).Start(c.Context(), "Login")
	defer span.End()

	ip := clientIP(c)
	log := zerolog.Ctx(ctx).With().Str("ip", ip).Logger()

	var req loginRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.ErrBadRequest
	}
	req.Email = strings.TrimSpace(req.Email)
	if req.Email == "" || req.Password == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "email and password are required"})
	}

	if err := h.auth.CheckRateLimit(ctx, ip); err != nil {
		if errors.Is(err, service.ErrRateLimited) {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": "too many login attempts, try again later"})
		}
		log.Error().Err(err).Msg("failed to check login rate limit")
		return fiber.ErrInternalServerError
	}

	result, err := h.auth.Login(ctx, ip, req.Email, req.Password)
	if err != nil {
		if errors.Is(err, service.ErrInvalidCredentials) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": genericCredentialsError})
		}
		log.Error().Err(err).Msg("failed to log in brand user")
		return fiber.ErrInternalServerError
	}

	return c.JSON(fiber.Map{
		"accessToken":  result.AccessToken,
		"refreshToken": result.RefreshToken,
		"expiresIn":    result.ExpiresIn,
	})
}

// Refresh handles POST /auth/refresh. No auth middleware — the refresh
// token itself is the credential. Validates the JWT, confirms the
// corresponding Valkey session key still exists (i.e. has not been
// revoked by logout), and issues a new access token.
func (h *AuthHandler) Refresh(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(brandTracerName).Start(c.Context(), "Refresh")
	defer span.End()

	log := zerolog.Ctx(ctx)

	var req refreshRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.ErrBadRequest
	}
	if strings.TrimSpace(req.RefreshToken) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "refreshToken is required"})
	}

	result, err := h.auth.Refresh(ctx, req.RefreshToken)
	if err != nil {
		if errors.Is(err, service.ErrInvalidToken) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid or expired token"})
		}
		log.Error().Err(err).Msg("failed to refresh access token")
		return fiber.ErrInternalServerError
	}

	return c.JSON(fiber.Map{
		"accessToken": result.AccessToken,
		"expiresIn":   result.ExpiresIn,
	})
}

// Logout handles POST /auth/logout. Protected by BrandAuth middleware.
// Revokes the refresh token's session by deleting its Valkey existence
// key. The brand_id from the authenticated access token (set by BrandAuth)
// is compared against the refresh token's own brand_id claim, so one
// brand's access token can never revoke another brand's session.
func (h *AuthHandler) Logout(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(brandTracerName).Start(c.Context(), "Logout")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	log := zerolog.Ctx(ctx).With().Str("brand_id", brandID).Logger()

	var req refreshRequest
	if err := c.BodyParser(&req); err != nil {
		return fiber.ErrBadRequest
	}
	if strings.TrimSpace(req.RefreshToken) == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "refreshToken is required"})
	}

	if err := h.auth.Logout(ctx, brandID, req.RefreshToken); err != nil {
		if errors.Is(err, service.ErrInvalidToken) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "invalid or expired token"})
		}
		log.Error().Err(err).Msg("failed to log out")
		return fiber.ErrInternalServerError
	}

	return c.SendStatus(fiber.StatusNoContent)
}

// clientIP returns the request's source IP for rate limiting purposes.
func clientIP(c *fiber.Ctx) string {
	return c.IP()
}
