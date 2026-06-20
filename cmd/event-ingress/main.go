// Command event-ingress buffers gesture/dwell events and batches writes to TimescaleDB.
package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"time"

	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.24.0"

	"github.com/provnak/atelier/config"
	"github.com/provnak/atelier/internal/handler"
	"github.com/provnak/atelier/internal/service"
	"github.com/provnak/atelier/internal/store"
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

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	dbPool, err := store.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatal().Err(err).Msg("failed to connect to database")
	}
	defer dbPool.Close()

	valkeyClient, err := store.NewValkeyClient(ctx, cfg.ValkeyURL)
	if err != nil {
		log.Fatal().Err(err).Msg("failed to connect to valkey")
	}
	defer func() {
		if err := valkeyClient.Close(); err != nil {
			log.Error().Err(err).Msg("failed to close valkey client")
		}
	}()

	eventStore := store.NewEventStore(valkeyClient, dbPool)
	eventService := service.NewEventService(eventStore)
	eventHandler := handler.NewEventHandler(eventService, log, cfg.SessionJWTSecret)

	// Background flush worker: ticks every FLUSH_INTERVAL_SEC, scans the
	// Valkey event buffer, and bulk-inserts each batch into TimescaleDB.
	// It runs for the lifetime of the process and is stopped via ctx
	// cancellation on shutdown.
	go runFlushWorker(ctx, log, eventService, time.Duration(cfg.FlushIntervalSec)*time.Second)

	mux := http.NewServeMux()
	mux.HandleFunc("/health", healthHandler(log))
	mux.HandleFunc("/events/batch", eventHandler.BatchEvents)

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

// runFlushWorker runs the background flush loop on a ticker until ctx is
// cancelled. Each tick calls EventService.FlushOnce and logs a summary —
// batches flushed, events flushed, and how long the pass took — regardless
// of whether anything was actually flushed that tick.
func runFlushWorker(ctx context.Context, log zerolog.Logger, svc *service.EventService, interval time.Duration) {
	log = log.With().Str("component", "flush_worker").Logger()
	log.Info().Dur("interval", interval).Msg("flush worker started")

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Info().Msg("flush worker stopping")
			return
		case <-ticker.C:
			start := time.Now()
			result := svc.FlushOnce(ctx, log)
			duration := time.Since(start)

			logEvent := log.Info()
			if result.BatchesFailed > 0 {
				logEvent = log.Warn()
			}
			logEvent.
				Int("batches_scanned", result.BatchesScanned).
				Int("batches_flushed", result.BatchesFlushed).
				Int("batches_failed", result.BatchesFailed).
				Int("events_flushed", result.EventsFlushed).
				Dur("duration", duration).
				Msg("flush tick complete")
		}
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
