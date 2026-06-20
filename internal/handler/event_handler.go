// Package handler contains HTTP handlers for event-ingress (and, for the
// other three services, their respective Fiber handlers).
package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/provnak/atelier/internal/middleware"
	"github.com/provnak/atelier/internal/model"
	"github.com/provnak/atelier/internal/service"
)

const eventTracerName = "event-ingress"

// EventHandler exposes the HTTP handler for POST /events/batch — the only
// write endpoint event-ingress has. It is a plain net/http.HandlerFunc
// (event-ingress does not use Fiber) so it can be wired directly into an
// http.ServeMux.
type EventHandler struct {
	service          *service.EventService
	log              zerolog.Logger
	sessionJWTSecret string
}

// NewEventHandler constructs an EventHandler.
func NewEventHandler(svc *service.EventService, log zerolog.Logger, sessionJWTSecret string) *EventHandler {
	return &EventHandler{service: svc, log: log, sessionJWTSecret: sessionJWTSecret}
}

// errorResponse is the JSON shape returned on every non-2xx response.
type errorResponse struct {
	Error string `json:"error"`
}

func writeJSONError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(errorResponse{Error: message})
}

// BatchEvents handles POST /events/batch. It validates the session token,
// validates the request body against the spec's rules (claim match, batch
// size, per-event field rules, forbidden fields, replay window), enforces
// the per-session rate limit, and — on success — writes the batch straight
// to the Valkey buffer. It never touches TimescaleDB: the response must be
// fast, and the flush worker owns the DB write entirely.
func (h *EventHandler) BatchEvents(w http.ResponseWriter, r *http.Request) {
	ctx, span := otel.Tracer(eventTracerName).Start(r.Context(), "BatchEvents")
	defer span.End()

	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	token := middleware.ExtractBearerToken(r)
	claims, err := middleware.ValidateSessionToken(token, h.sessionJWTSecret)
	if err != nil {
		h.log.Debug().Err(err).Msg("rejected batch: invalid session token")
		writeJSONError(w, http.StatusUnauthorized, "invalid or expired session token")
		return
	}

	span.SetAttributes(
		attribute.String("session_id", claims.SessionID),
		attribute.String("space_id", claims.SpaceID),
		attribute.String("brand_id", claims.BrandID),
	)
	log := h.log.With().
		Str("session_id", claims.SessionID).
		Str("space_id", claims.SpaceID).
		Str("brand_id", claims.BrandID).
		Logger()

	// Read the body once, decode it twice: once into the typed struct (for
	// the normal validation path) and once into a loosely-typed
	// []map[string]any (to catch forbidden field names that the typed
	// struct would otherwise silently drop).
	body, err := readLimitedBody(r)
	if err != nil {
		log.Debug().Err(err).Msg("rejected batch: failed to read body")
		writeJSONError(w, http.StatusBadRequest, "failed to read request body")
		return
	}

	var req model.EventBatchRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	var rawBody struct {
		Events []map[string]any `json:"events"`
	}
	if err := json.Unmarshal(body, &rawBody); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	if err := h.service.ValidateBatch(&req, claims, rawBody.Events, time.Now()); err != nil {
		if errors.Is(err, service.ErrValidation) {
			log.Debug().Err(err).Msg("rejected batch: validation failed")
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		log.Error().Err(err).Msg("unexpected error validating batch")
		writeJSONError(w, http.StatusInternalServerError, "internal error")
		return
	}

	if err := h.service.CheckRateLimit(ctx, claims.SessionID); err != nil {
		if errors.Is(err, service.ErrEventRateLimited) {
			log.Debug().Msg("rejected batch: rate limit exceeded")
			writeJSONError(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
		log.Error().Err(err).Msg("failed to check rate limit")
		writeJSONError(w, http.StatusInternalServerError, "internal error")
		return
	}

	batchID, accepted, err := h.service.BufferBatch(ctx, &req)
	if err != nil {
		log.Error().Err(err).Msg("failed to write event batch to buffer")
		writeJSONError(w, http.StatusInternalServerError, "internal error")
		return
	}

	log.Info().Str("batch_id", batchID).Int("accepted", accepted).Msg("event batch buffered")

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]int{"accepted": accepted})
}

// maxBodyBytes caps the request body size read for a batch. 100 events at a
// generous per-event size comfortably fits well under this; it exists to
// stop a malicious/broken client from forcing unbounded memory use before
// validation even runs.
const maxBodyBytes = 1 << 20 // 1 MiB

func readLimitedBody(r *http.Request) ([]byte, error) {
	defer r.Body.Close()
	return io.ReadAll(io.LimitReader(r.Body, maxBodyBytes))
}
