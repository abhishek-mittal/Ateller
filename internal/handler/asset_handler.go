// Package handler contains HTTP handlers for the asset-service.
package handler

import (
	"errors"
	"io"
	"mime/multipart"

	"github.com/gofiber/fiber/v2"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/provnak/atelier/internal/service"
	"github.com/provnak/atelier/internal/store"
)

const assetTracerName = "asset-service"

// maxAssetSizeBytes mirrors service.MaxAssetSizeBytes for the
// Content-Length pre-check, so the handler can reject an oversized upload
// (413) before reading the full multipart body into memory, per the task
// spec's step 4 ("Enforce 100MB limit — reject before reading full body if
// Content-Length > 100MB").
const maxAssetSizeBytes = service.MaxAssetSizeBytes

// AssetHandler exposes the asset-service HTTP handlers: upload, status
// polling, and presigned URL issuance.
type AssetHandler struct {
	service *service.AssetService
	log     zerolog.Logger
}

// NewAssetHandler builds an AssetHandler.
func NewAssetHandler(svc *service.AssetService, log zerolog.Logger) *AssetHandler {
	return &AssetHandler{service: svc, log: log}
}

// Upload handles POST /assets/upload. Protected by BrandAuth middleware.
func (h *AssetHandler) Upload(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(assetTracerName).Start(c.Context(), "Upload")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	log := h.log.With().Str("brand_id", brandID).Logger()
	span.SetAttributes(attribute.String("brand_id", brandID))

	if err := h.service.CheckUploadRateLimit(ctx, brandID); err != nil {
		if errors.Is(err, service.ErrUploadRateLimited) {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": "upload rate limit exceeded, try again later"})
		}
		log.Error().Err(err).Msg("failed to check upload rate limit")
		return fiber.ErrInternalServerError
	}

	// Reject oversized uploads before reading the full body, using the
	// Content-Length header. Fiber's own BodyLimit (set above this in
	// main.go) is a second line of defense at the framework level.
	if contentLength := c.Request().Header.ContentLength(); contentLength > maxAssetSizeBytes {
		return c.Status(fiber.StatusRequestEntityTooLarge).JSON(fiber.Map{"error": "file exceeds maximum size of 100MB"})
	}

	fileHeader, err := c.FormFile("file")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "file field is required"})
	}

	if fileHeader.Size > maxAssetSizeBytes {
		return c.Status(fiber.StatusRequestEntityTooLarge).JSON(fiber.Map{"error": "file exceeds maximum size of 100MB"})
	}

	productID := optionalProductID(c.FormValue("productId"))

	data, err := readFormFile(fileHeader)
	if err != nil {
		log.Error().Err(err).Msg("failed to read uploaded file")
		return fiber.ErrInternalServerError
	}

	assetID, err := h.service.Upload(ctx, log, service.UploadParams{
		BrandID:   brandID,
		ProductID: productID,
		Filename:  fileHeader.Filename,
		Data:      data,
	})
	if err != nil {
		switch {
		case errors.Is(err, service.ErrTooLarge):
			return c.Status(fiber.StatusRequestEntityTooLarge).JSON(fiber.Map{"error": "file exceeds maximum size of 100MB"})
		case errors.Is(err, service.ErrTooSmall),
			errors.Is(err, service.ErrNotGLTF),
			errors.Is(err, service.ErrMalformedGLB),
			errors.Is(err, service.ErrUnsupportedGLTFVersion),
			errors.Is(err, service.ErrBlockedExtension):
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		default:
			log.Error().Err(err).Msg("failed to process asset upload")
			return fiber.ErrInternalServerError
		}
	}

	return c.Status(fiber.StatusAccepted).JSON(fiber.Map{
		"assetId": assetID,
		"status":  "processing",
		"pollUrl": "/assets/" + assetID + "/status",
	})
}

// Status handles GET /assets/:assetId/status. Protected by BrandAuth
// middleware.
func (h *AssetHandler) Status(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(assetTracerName).Start(c.Context(), "Status")
	defer span.End()

	brandID, ok := c.Locals("brand_id").(string)
	if !ok || brandID == "" {
		return fiber.ErrUnauthorized
	}

	assetID := c.Params("assetId")
	span.SetAttributes(attribute.String("brand_id", brandID), attribute.String("asset_id", assetID))

	log := h.log.With().Str("brand_id", brandID).Str("asset_id", assetID).Logger()

	if assetID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "assetId is required")
	}

	resp, err := h.service.GetStatus(ctx, brandID, assetID)
	if err != nil {
		if errors.Is(err, store.ErrAssetNotFound) {
			return fiber.NewError(fiber.StatusNotFound, "asset not found")
		}
		log.Error().Err(err).Msg("failed to get asset status")
		return fiber.ErrInternalServerError
	}

	return c.JSON(resp)
}

// PresignedURL handles GET /assets/:assetId/url?lod=0. No auth — called by
// the renderer with an anonymous session.
func (h *AssetHandler) PresignedURL(c *fiber.Ctx) error {
	ctx, span := otel.Tracer(assetTracerName).Start(c.Context(), "PresignedURL")
	defer span.End()

	assetID := c.Params("assetId")
	span.SetAttributes(attribute.String("asset_id", assetID))

	log := h.log.With().Str("asset_id", assetID).Logger()

	if assetID == "" {
		return fiber.NewError(fiber.StatusBadRequest, "assetId is required")
	}

	lod, err := parseLOD(c.Query("lod"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "lod must be 0, 1, or 2"})
	}

	resp, err := h.service.GetPresignedURL(ctx, log, assetID, lod)
	if err != nil {
		if errors.Is(err, service.ErrLODNotReady) {
			return fiber.NewError(fiber.StatusNotFound, "asset not found or lod not ready")
		}
		log.Error().Err(err).Msg("failed to get presigned url")
		return fiber.ErrInternalServerError
	}

	return c.JSON(resp)
}

// parseLOD validates the lod query param, which must be exactly "0", "1",
// or "2".
func parseLOD(raw string) (int, error) {
	switch raw {
	case "0":
		return 0, nil
	case "1":
		return 1, nil
	case "2":
		return 2, nil
	default:
		return 0, service.ErrInvalidLOD
	}
}

// optionalProductID returns nil for an empty string, otherwise a pointer to
// the trimmed value. productId is an optional UUID field on upload; the
// handler does not validate its UUID shape beyond non-empty, leaving FK
// enforcement to Postgres.
func optionalProductID(raw string) *string {
	if raw == "" {
		return nil
	}
	return &raw
}

// readFormFile reads the full contents of a multipart file header.
func readFormFile(fh *multipart.FileHeader) ([]byte, error) {
	f, err := fh.Open()
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}
