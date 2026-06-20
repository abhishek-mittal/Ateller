package handler

import (
	"github.com/gofiber/fiber/v2"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/provnak/atelier/internal/service"
)

const analyticsTracerName = "brand-api"

// AnalyticsHandler exposes brand-api's four analytics endpoints: dwell,
// sessions, cards, and zoom. Every handler reads brand_id exclusively from
// c.Locals (set by the BrandAuth middleware from the validated JWT claim)
// — never from a query param or request body.
type AnalyticsHandler struct {
	service *service.AnalyticsService
	log     zerolog.Logger
}

// NewAnalyticsHandler constructs an AnalyticsHandler.
func NewAnalyticsHandler(svc *service.AnalyticsService, log zerolog.Logger) *AnalyticsHandler {
	return &AnalyticsHandler{service: svc, log: log}
}

// GetDwell handles GET /brand/analytics/dwell?spaceId=&productId=&from=&to=.
func (h *AnalyticsHandler) GetDwell(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(analyticsTracerName).Start(c.Context(), "GetDwell")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	spaceID := c.Query("spaceId")
	if spaceID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "spaceId is required")
	}
	productID := c.Query("productId")

	span.SetAttributes(attribute.String("brand_id", brandID), attribute.String("space_id", spaceID))
	log := h.log.With().Str("brand_id", brandID).Str("space_id", spaceID).Logger()

	from, to, err := service.ParseDateRange(c.Query("from"), c.Query("to"))
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid from/to date range")
	}

	rows, err := h.service.GetDwell(ctx, brandID, spaceID, productID, from, to)
	if err != nil {
		log.Error().Err(err).Msg("failed to query dwell analytics")
		return fiber.ErrInternalServerError
	}

	return c.JSON(rows)
}

// GetSessions handles GET /brand/analytics/sessions?spaceId=&from=&to=.
func (h *AnalyticsHandler) GetSessions(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(analyticsTracerName).Start(c.Context(), "GetSessions")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	spaceID := c.Query("spaceId")
	if spaceID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "spaceId is required")
	}

	span.SetAttributes(attribute.String("brand_id", brandID), attribute.String("space_id", spaceID))
	log := h.log.With().Str("brand_id", brandID).Str("space_id", spaceID).Logger()

	from, to, err := service.ParseDateRange(c.Query("from"), c.Query("to"))
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid from/to date range")
	}

	rows, err := h.service.GetSessionCounts(ctx, brandID, spaceID, from, to)
	if err != nil {
		log.Error().Err(err).Msg("failed to query session analytics")
		return fiber.ErrInternalServerError
	}

	return c.JSON(rows)
}

// GetCards handles GET /brand/analytics/cards?spaceId=&productId=&from=&to=.
func (h *AnalyticsHandler) GetCards(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(analyticsTracerName).Start(c.Context(), "GetCards")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	spaceID := c.Query("spaceId")
	if spaceID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "spaceId is required")
	}
	productID := c.Query("productId")

	span.SetAttributes(attribute.String("brand_id", brandID), attribute.String("space_id", spaceID))
	log := h.log.With().Str("brand_id", brandID).Str("space_id", spaceID).Logger()

	from, to, err := service.ParseDateRange(c.Query("from"), c.Query("to"))
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid from/to date range")
	}

	rows, err := h.service.GetCardLayerCounts(ctx, brandID, spaceID, productID, from, to)
	if err != nil {
		log.Error().Err(err).Msg("failed to query card layer analytics")
		return fiber.ErrInternalServerError
	}

	return c.JSON(rows)
}

// GetZoom handles GET /brand/analytics/zoom?spaceId=&productId=&from=&to=.
func (h *AnalyticsHandler) GetZoom(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(analyticsTracerName).Start(c.Context(), "GetZoom")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	spaceID := c.Query("spaceId")
	if spaceID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "spaceId is required")
	}
	productID := c.Query("productId")

	span.SetAttributes(attribute.String("brand_id", brandID), attribute.String("space_id", spaceID))
	log := h.log.With().Str("brand_id", brandID).Str("space_id", spaceID).Logger()

	from, to, err := service.ParseDateRange(c.Query("from"), c.Query("to"))
	if err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "invalid from/to date range")
	}

	rows, err := h.service.GetZoomStats(ctx, brandID, spaceID, productID, from, to)
	if err != nil {
		log.Error().Err(err).Msg("failed to query zoom analytics")
		return fiber.ErrInternalServerError
	}

	return c.JSON(rows)
}
