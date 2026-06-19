// Command brand-api handles brand authentication, admin operations, and analytics.
package main

import (
	"context"
	"os"

	"github.com/gofiber/fiber/v2"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.24.0"

	"github.com/provnak/atelier/config"
)

const serviceName = "brand-api"

func main() {
	cfg := config.Load("8004")

	zerolog.SetGlobalLevel(parseLogLevel(cfg.LogLevel))
	log := zerolog.New(os.Stdout).With().Timestamp().Str("service", serviceName).Logger()

	shutdownTracer, err := setupTracer(context.Background())
	if err != nil {
		log.Error().Err(err).Msg("failed to set up tracer")
	}
	defer func() {
		if err := shutdownTracer(context.Background()); err != nil {
			log.Error().Err(err).Msg("failed to shut down tracer")
		}
	}()

	app := fiber.New()

	app.Get("/health", func(c *fiber.Ctx) error {
		_, span := otel.Tracer(serviceName).Start(c.Context(), "Health")
		defer span.End()

		return c.JSON(fiber.Map{
			"status":  "ok",
			"service": serviceName,
		})
	})

	log.Info().Str("port", cfg.Port).Msg("starting " + serviceName)

	if err := app.Listen(":" + cfg.Port); err != nil {
		log.Error().Err(err).Msg("server stopped")
		os.Exit(1)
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
