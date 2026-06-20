package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"github.com/provnak/atelier/internal/model"
	"github.com/provnak/atelier/internal/store"
)

const (
	// maxEventsPerBatch is the maximum number of events accepted in a
	// single POST /events/batch request.
	maxEventsPerBatch = 100

	// maxEventAge is how far in the past an event's ts may be. Anything
	// older is rejected to prevent replay of stale batches.
	maxEventAge = 2 * time.Minute

	// rateLimitWindow is the fixed window batch requests are counted in.
	rateLimitWindow = 1 * time.Minute

	// rateLimitMax is the maximum number of POST /events/batch requests
	// allowed per session within rateLimitWindow.
	rateLimitMax = 60
)

// Validation/auth error sentinels. The handler maps these to HTTP status
// codes; the service layer never knows about HTTP.
var (
	// ErrEventRateLimited is returned when a session has exceeded
	// rateLimitMax batch submissions within rateLimitWindow.
	ErrEventRateLimited = errors.New("rate limit exceeded")

	// ErrValidation wraps any request-shape or content validation failure.
	// The message is safe to return to the client.
	ErrValidation = errors.New("validation failed")
)

// EventService implements the business logic for event-ingress: request
// validation against session claims, rate limiting, and buffering valid
// batches to Valkey. The flush worker (separate from request handling)
// also lives here since it shares the EventStore and the field-mapping
// logic.
type EventService struct {
	store *store.EventStore
}

// NewEventService constructs an EventService.
func NewEventService(eventStore *store.EventStore) *EventService {
	return &EventService{store: eventStore}
}

// validationError builds a client-safe error wrapping ErrValidation with a
// specific, field-level reason.
func validationError(reason string) error {
	return fmt.Errorf("%w: %s", ErrValidation, reason)
}

// CheckRateLimit increments and checks the per-session batch counter.
// Returns ErrRateLimited once the session has exceeded rateLimitMax
// requests within rateLimitWindow.
func (s *EventService) CheckRateLimit(ctx context.Context, sessionID string) error {
	count, err := s.store.IncrRateLimit(ctx, sessionID, rateLimitWindow)
	if err != nil {
		return fmt.Errorf("check rate limit: %w", err)
	}
	if count > rateLimitMax {
		return ErrEventRateLimited
	}
	return nil
}

// ValidateBatch checks a parsed request body against the session token
// claims and the field/type rules from the event-ingress service spec. It
// returns a validationError-wrapped error describing the first failure
// found. rawEvents is the same batch decoded as []map[string]any, used
// only to detect forbidden field names (x/y/z/landmarks/coordinates/
// position) anywhere in an event object — RawEvent's typed struct would
// silently drop unknown fields, which is exactly what we must NOT do here.
func (s *EventService) ValidateBatch(req *model.EventBatchRequest, claims *model.SessionClaims, rawEvents []map[string]any, now time.Time) error {
	if req.SessionID != claims.SessionID {
		return validationError("sessionId does not match session token")
	}
	if req.SpaceID != claims.SpaceID {
		return validationError("spaceId does not match session token")
	}
	if req.BrandID != claims.BrandID {
		return validationError("brandId does not match session token")
	}

	if len(req.Events) == 0 {
		return validationError("events must be a non-empty array")
	}
	if len(req.Events) > maxEventsPerBatch {
		return validationError("events array exceeds maximum of 100")
	}

	oldestAllowed := now.Add(-maxEventAge).UnixMilli()

	for i, ev := range req.Events {
		if i < len(rawEvents) {
			if forbidden := findForbiddenField(rawEvents[i]); forbidden != "" {
				return validationError(fmt.Sprintf("event %d contains forbidden field %q", i, forbidden))
			}
		}

		if !model.AllowedEventTypes[ev.Type] {
			return validationError(fmt.Sprintf("event %d has invalid type %q", i, ev.Type))
		}

		if ev.Ts <= 0 {
			return validationError(fmt.Sprintf("event %d missing ts", i))
		}
		if ev.Ts < oldestAllowed {
			return validationError(fmt.Sprintf("event %d ts is older than 2 minutes", i))
		}
		if ev.Ts > now.Add(maxEventAge).UnixMilli() {
			// Reject clock-skew-implausible future timestamps too — not
			// explicitly required by the spec, but consistent with "ts must
			// be within the last 2 minutes" and prevents poisoning analytics
			// with future-dated events.
			return validationError(fmt.Sprintf("event %d ts is in the future", i))
		}

		switch ev.Type {
		case model.EventTypeDwell:
			if ev.DurationMs == nil || *ev.DurationMs <= 0 {
				return validationError(fmt.Sprintf("event %d (dwell) requires positive durationMs", i))
			}
		case model.EventTypeZoom:
			if ev.Depth == nil || *ev.Depth < 0 || *ev.Depth > 100 {
				return validationError(fmt.Sprintf("event %d (zoom) requires depth between 0 and 100", i))
			}
		case model.EventTypeCardLayer:
			if !model.AllowedCardLayers[ev.Layer] {
				return validationError(fmt.Sprintf("event %d (card_layer) requires layer in initial|detail|deep", i))
			}
		}
	}

	return nil
}

// findForbiddenField walks a single decoded event object (and any nested
// objects/arrays within it) looking for a key in model.ForbiddenFieldNames.
// Returns the offending field name, or "" if none found.
func findForbiddenField(obj map[string]any) string {
	for k, v := range obj {
		if model.ForbiddenFieldNames[k] {
			return k
		}
		switch nested := v.(type) {
		case map[string]any:
			if f := findForbiddenField(nested); f != "" {
				return f
			}
		case []any:
			for _, item := range nested {
				if nestedObj, ok := item.(map[string]any); ok {
					if f := findForbiddenField(nestedObj); f != "" {
						return f
					}
				}
			}
		}
	}
	return ""
}

// BufferBatch writes a validated batch to Valkey under a freshly generated
// batchId. Returns the batchId and number of events accepted.
func (s *EventService) BufferBatch(ctx context.Context, req *model.EventBatchRequest) (batchID string, accepted int, err error) {
	buffered := make([]model.BufferedEvent, 0, len(req.Events))
	for _, ev := range req.Events {
		buffered = append(buffered, model.BufferedEvent{
			SessionID:  req.SessionID,
			SpaceID:    req.SpaceID,
			BrandID:    req.BrandID,
			Type:       ev.Type,
			ProductID:  ev.ProductID,
			DurationMs: ev.DurationMs,
			Depth:      ev.Depth,
			Layer:      ev.Layer,
			Ts:         ev.Ts,
		})
	}

	payload, err := json.Marshal(buffered)
	if err != nil {
		return "", 0, fmt.Errorf("marshal event batch: %w", err)
	}

	batchID = uuid.NewString()
	if err := s.store.WriteBatch(ctx, batchID, payload); err != nil {
		return "", 0, err
	}

	return batchID, len(buffered), nil
}

// FlushResult summarizes one tick of the background flush worker.
type FlushResult struct {
	BatchesScanned int
	BatchesFlushed int
	BatchesFailed  int
	EventsFlushed  int
}

// FlushOnce performs a single flush pass: scan all event:buffer:* keys,
// parse and insert each batch into TimescaleDB via CopyFrom, and delete the
// Valkey key on success. On any single-batch failure it logs the error and
// leaves that key in place for the next tick — it never aborts the whole
// pass because one batch failed.
func (s *EventService) FlushOnce(ctx context.Context, log zerolog.Logger) FlushResult {
	var result FlushResult

	keys, err := s.store.ScanBufferKeys(ctx)
	if err != nil {
		log.Error().Err(err).Msg("flush worker: failed to scan event buffer keys")
		return result
	}

	result.BatchesScanned = len(keys)

	for _, key := range keys {
		payload, err := s.store.GetBatch(ctx, key)
		if err != nil {
			if errors.Is(err, redis.Nil) {
				// Key expired between scan and get — nothing to flush, not
				// a failure.
				continue
			}
			log.Error().Err(err).Str("key", key).Msg("flush worker: failed to read batch")
			result.BatchesFailed++
			continue
		}

		var events []model.BufferedEvent
		if err := json.Unmarshal(payload, &events); err != nil {
			// Malformed payload can never succeed on retry. Log loudly but
			// still leave the key — the spec's retry semantics apply
			// uniformly to "on failure"; a human can inspect and clear it.
			log.Error().Err(err).Str("key", key).Msg("flush worker: failed to parse batch payload")
			result.BatchesFailed++
			continue
		}

		n, err := s.store.InsertBatch(ctx, events)
		if err != nil {
			log.Error().Err(err).Str("key", key).Int("event_count", len(events)).Msg("flush worker: failed to insert batch, will retry next tick")
			result.BatchesFailed++
			continue
		}

		if err := s.store.DeleteBatch(ctx, key); err != nil {
			// Insert succeeded but the delete failed: the batch will be
			// re-inserted next tick (duplicate rows in an append-only
			// analytics table is an acceptable trade-off against losing
			// events; the alternative — deleting before insert succeeds —
			// risks silent data loss instead).
			log.Error().Err(err).Str("key", key).Msg("flush worker: insert succeeded but failed to delete buffer key")
			result.BatchesFailed++
			continue
		}

		result.BatchesFlushed++
		result.EventsFlushed += int(n)
	}

	return result
}
