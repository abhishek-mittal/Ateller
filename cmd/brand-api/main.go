// Command brand-api handles brand authentication, admin operations, and analytics.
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

const serviceName = "brand-api"

func main() {
	cfg := config.Load("8004")

	zerolog.SetGlobalLevel(parseLogLevel(cfg.LogLevel))
	log := zerolog.New(os.Stdout).With().Timestamp().Str("service", serviceName).Logger()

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

	if cfg.JWTSecret == "" {
		log.Fatal().Msg("JWT_SECRET is required")
	}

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
	defer valkeyClient.Close()

	if err := valkeyClient.Ping(ctx).Err(); err != nil {
		log.Fatal().Err(err).Msg("failed to ping valkey")
	}

	authStore := store.NewAuthStore(pgPool)
	authService := service.NewAuthService(authStore, valkeyClient, cfg.JWTSecret)
	authHandler := handler.NewAuthHandler(authService)

	analyticsStore := store.NewAnalyticsStore(pgPool)
	analyticsService := service.NewAnalyticsService(analyticsStore)
	analyticsHandler := handler.NewAnalyticsHandler(analyticsService, log)

	app := fiber.New(fiber.Config{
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

	app.Post("/auth/login", authHandler.Login)
	app.Post("/auth/refresh", authHandler.Refresh)

	brandAuth := middleware.BrandAuth(cfg.JWTSecret)

	app.Post("/auth/logout", brandAuth, authHandler.Logout)

	brand := app.Group("/brand", brandAuth)

	brand.Get("/analytics/dwell", analyticsHandler.GetDwell)
	brand.Get("/analytics/sessions", analyticsHandler.GetSessions)
	brand.Get("/analytics/cards", analyticsHandler.GetCards)
	brand.Get("/analytics/zoom", analyticsHandler.GetZoom)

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
