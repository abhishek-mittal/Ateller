// Package handler contains HTTP handlers for the space-api service.
package handler

import (
	"errors"

	"github.com/gofiber/fiber/v2"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/provnak/atelier/internal/service"
	"github.com/provnak/atelier/internal/store"
)

const spaceTracerName = "space-api"

// SpaceHandler exposes the HTTP handlers for the space-api service's two
// core endpoints: resolving a space's full config and issuing anonymous
// session tokens.
type SpaceHandler struct {
	service *service.SpaceService
	log     zerolog.Logger
}

// NewSpaceHandler constructs a SpaceHandler.
func NewSpaceHandler(svc *service.SpaceService, log zerolog.Logger) *SpaceHandler {
	return &SpaceHandler{service: svc, log: log}
}

// GetSpace handles GET /spaces/:spaceId. It is the main endpoint the
// Three.js renderer calls to bootstrap a space — cache-then-DB, returning
// the fully-resolved config including active products.
func (h *SpaceHandler) GetSpace(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(spaceTracerName).Start(c.Context(), "GetSpace")
	defer span.End()

	spaceID := c.Params("spaceId")
	span.SetAttributes(attribute.String("space_id", spaceID))

	log := h.log.With().Str("space_id", spaceID).Logger()

	if spaceID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "spaceId is required")
	}

	config, err := h.service.GetSpaceConfig(ctx, log, spaceID)
	if err != nil {
		if errors.Is(err, store.ErrSpaceNotFound) {
			return fiber.NewError(fiber.StatusNotFound, "space not found")
		}
		log.Error().Err(err).Msg("failed to resolve space config")
		return fiber.ErrInternalServerError
	}

	return c.JSON(config)
}

// CreateSession handles POST /spaces/:spaceId/session. It issues a signed,
// short-lived anonymous session token used by the renderer to sign
// event-ingress payloads, subject to a per-IP rate limit.
func (h *SpaceHandler) CreateSession(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(spaceTracerName).Start(c.Context(), "CreateSession")
	defer span.End()

	spaceID := c.Params("spaceId")
	span.SetAttributes(attribute.String("space_id", spaceID))

	log := h.log.With().Str("space_id", spaceID).Logger()

	if spaceID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "spaceId is required")
	}

	clientIP := c.IP()

	token, err := h.service.CreateSession(ctx, log, spaceID, clientIP)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrSpaceNotFound):
			return fiber.NewError(fiber.StatusNotFound, "space not found")
		case errors.Is(err, service.ErrSessionRateLimited):
			return fiber.NewError(fiber.StatusTooManyRequests, "rate limit exceeded")
		default:
			log.Error().Err(err).Msg("failed to create session")
			return fiber.ErrInternalServerError
		}
	}

	return c.JSON(token)
}
