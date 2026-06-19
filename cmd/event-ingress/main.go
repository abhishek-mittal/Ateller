// Command event-ingress buffers gesture/dwell events and batches writes to TimescaleDB.
package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"

	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.24.0"

	"github.com/provnak/atelier/config"
)

const serviceName = "event-ingress"

func main() {
	cfg := config.Load("8003")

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

	mux := http.NewServeMux()
	mux.HandleFunc("/health", healthHandler(log))

	log.Info().
		Str("port", cfg.Port).
		Int("worker_pool_size", cfg.WorkerPoolSize).
		Int("flush_interval_sec", cfg.FlushIntervalSec).
		Msg("starting " + serviceName)

	if err := http.ListenAndServe(":"+cfg.Port, mux); err != nil {
		log.Error().Err(err).Msg("server stopped")
		os.Exit(1)
	}
}

func healthHandler(log zerolog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, span := otel.Tracer(serviceName).Start(r.Context(), "Health")
		defer span.End()

		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(map[string]string{
			"status":  "ok",
			"service": serviceName,
		}); err != nil {
			log.Error().Err(err).Msg("failed to encode health response")
		}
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
