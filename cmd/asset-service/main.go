// Command asset-service handles GLB upload, LOD generation, and R2 presigned URLs.
package main

import (
	"context"
	"os"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.24.0"

	"github.com/provnak/atelier/config"
	"github.com/provnak/atelier/internal/handler"
	"github.com/provnak/atelier/internal/middleware"
	"github.com/provnak/atelier/internal/service"
	"github.com/provnak/atelier/internal/store"
)

const serviceName = "asset-service"

// maxRequestBodyBytes is Fiber's framework-level body size ceiling. It is
// set comfortably above the 100MB business-rule limit (enforced in the
// handler via Content-Length and a post-parse size check) so that
// legitimate near-100MB multipart uploads are never truncated by
// multipart boundary/header overhead before the handler gets a chance to
// return its own clear 413 message.
const maxRequestBodyBytes = 105 * 1024 * 1024

func main() {
	cfg := config.Load("8002")

	zerolog.SetGlobalLevel(parseLogLevel(cfg.LogLevel))
	log := zerolog.New(os.Stdout).With().Timestamp().Str("service", serviceName).Logger()

	if cfg.JWTSecret == "" {
		log.Fatal().Msg("JWT_SECRET is required")
	}

	ctx := context.Background()

	shutdownTracer, err := setupTracer(ctx)
	if err != nil {
		log.Error().Err(err).Msg("failed to set up tracer")
	}
	defer func() {
		if err := shutdownTracer(context.Background()); err != nil {
			log.Error().Err(err).Msg("failed to shut down tracer")
		}
	}()

	pgPool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatal().Err(err).Msg("failed to create postgres pool")
	}
	defer pgPool.Close()

	if err := pgPool.Ping(ctx); err != nil {
		log.Fatal().Err(err).Msg("failed to ping postgres")
	}

	valkeyOpts, err := redis.ParseURL(cfg.ValkeyURL)
	if err != nil {
		log.Fatal().Err(err).Msg("failed to parse VALKEY_URL")
	}
	valkeyClient := redis.NewClient(valkeyOpts)
	defer func() {
		if err := valkeyClient.Close(); err != nil {
			log.Error().Err(err).Msg("failed to close valkey client")
		}
	}()

	if err := valkeyClient.Ping(ctx).Err(); err != nil {
		log.Fatal().Err(err).Msg("failed to ping valkey")
	}

	r2Client, err := store.NewR2Client(store.R2Config{
		AccountID:   cfg.R2AccountID,
		Endpoint:    cfg.R2Endpoint,
		AccessKeyID: cfg.R2AccessKeyID,
		SecretKey:   cfg.R2SecretKey,
		Bucket:      cfg.R2Bucket,
	})
	if err != nil {
		log.Fatal().Err(err).Msg("failed to create r2 client")
	}

	assetStore := store.NewAssetStore(pgPool)

	// The LOD job queue is created here and shared between the upload
	// handler (producer, via AssetService) and the LOD worker pool
	// (consumer, started below). See internal/service/lod_queue.go for the
	// queue's own scope notes.
	lodQueue := service.NewLODQueue(log)

	assetService := service.NewAssetService(assetStore, r2Client, valkeyClient, lodQueue)
	assetHandler := handler.NewAssetHandler(assetService, log)

	// Start the LOD generation worker pool. It drains the same lodQueue the
	// upload handler enqueues to, so jobs already sitting in the buffer
	// (e.g. from before this call, however unlikely) are picked up
	// immediately. Start returns once goroutines are launched — it never
	// blocks server startup or the HTTP layer.
	lodWorkerPool := service.NewLODWorkerPool(lodQueue, assetStore, r2Client, log)
	lodWorkerPool.Start(cfg.LODWorkerCount)

	app := fiber.New(fiber.Config{
		BodyLimit:    maxRequestBodyBytes,
		ErrorHandler: errorHandler(log),
	})

	app.Get("/health", func(c *fiber.Ctx) error {
		_, span := otel.Tracer(serviceName).Start(c.Context(), "Health")
		defer span.End()

		return c.JSON(fiber.Map{
			"status":  "ok",
			"service": serviceName,
		})
	})

	brandAuth := middleware.BrandAuth(cfg.JWTSecret)

	app.Post("/assets/upload", brandAuth, assetHandler.Upload)
	app.Get("/assets/:assetId/status", brandAuth, assetHandler.Status)
	app.Get("/assets/:assetId/url", assetHandler.PresignedURL)

	log.Info().Str("port", cfg.Port).Msg("starting " + serviceName)

	if err := app.Listen(":" + cfg.Port); err != nil {
		log.Error().Err(err).Msg("server stopped")
		os.Exit(1)
	}
}

// errorHandler ensures Fiber's default error handler never leaks internal
// error details (e.g. stack traces or raw error strings) to clients.
func errorHandler(log zerolog.Logger) fiber.ErrorHandler {
	return func(c *fiber.Ctx, err error) error {
		code := fiber.StatusInternalServerError
		message := "internal server error"

		if fe, ok := err.(*fiber.Error); ok {
			code = fe.Code
			message = fe.Message
		}

		if code >= fiber.StatusInternalServerError {
			log.Error().Err(err).Int("status", code).Msg("unhandled request error")
			message = "internal server error"
		}

		return c.Status(code).JSON(fiber.Map{"error": message})
	}
}

func setupTracer(ctx context.Context) (func(context.Context) error, error) {
	exporter, err := stdouttrace.New(stdouttrace.WithPrettyPrint())
	if err != nil {
		return func(context.Context) error { return nil }, err
	}

	res, err := resource.New(ctx, resource.WithAttributes(
		semconv.ServiceName(serviceName),
	))
	if err != nil {
		return func(context.Context) error { return nil }, err
	}

	tp := sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(exporter),
		sdktrace.WithResource(res),
	)
	otel.SetTracerProvider(tp)

	return tp.Shutdown, nil
}

func parseLogLevel(level string) zerolog.Level {
	parsed, err := zerolog.ParseLevel(level)
	if err != nil {
		return zerolog.InfoLevel
	}
	return parsed
}
