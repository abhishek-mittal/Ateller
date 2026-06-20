package model

// EventBatchRequest is the body for POST /events/batch. sessionId, spaceId,
// and brandId must match the corresponding claims on the caller's session
// token exactly — they are never trusted on their own.
type EventBatchRequest struct {
	SessionID string     `json:"sessionId"`
	SpaceID   string     `json:"spaceId"`
	BrandID   string     `json:"brandId"`
	Events    []RawEvent `json:"events"`
}

// RawEvent is a single analytics event as received on the wire.
type RawEvent struct {
	Type       string   `json:"type"`
	ProductID  string   `json:"productId,omitempty"`
	DurationMs *int64   `json:"durationMs,omitempty"`
	Depth      *float64 `json:"depth,omitempty"`
	Layer      string   `json:"layer,omitempty"`
	Ts         int64    `json:"ts"`
}

// Allowed event types per the event-ingress service spec.
const (
	EventTypeDwell        = "dwell"
	EventTypeZoom         = "zoom"
	EventTypeCardLayer    = "card_layer"
	EventTypePan          = "pan"
	EventTypeSessionStart = "session_start"
	EventTypeSessionEnd   = "session_end"
)

// AllowedEventTypes is the full set of event types event-ingress accepts.
var AllowedEventTypes = map[string]bool{
	EventTypeDwell:        true,
	EventTypeZoom:         true,
	EventTypeCardLayer:    true,
	EventTypePan:          true,
	EventTypeSessionStart: true,
	EventTypeSessionEnd:   true,
}

// AllowedCardLayers are the valid values for a card_layer event's layer field.
var AllowedCardLayers = map[string]bool{
	"initial": true,
	"detail":  true,
	"deep":    true,
}

// ForbiddenFieldNames are field names that, if present anywhere in an event
// object, force the entire batch to be rejected with 400. These are the
// fields that could carry camera coordinates, landmark data, or position
// vectors — none of which may ever reach this service.
var ForbiddenFieldNames = map[string]bool{
	"x":           true,
	"y":           true,
	"z":           true,
	"landmarks":   true,
	"coordinates": true,
	"position":    true,
}

// BufferedEvent is the shape persisted to the Valkey event buffer. It
// carries the batch-level session/space/brand identity alongside each
// individual event so the flush worker can map straight to session_events
// columns without re-deriving anything from the JWT (the token is long gone
// by flush time).
type BufferedEvent struct {
	SessionID  string   `json:"sessionId"`
	SpaceID    string   `json:"spaceId"`
	BrandID    string   `json:"brandId"`
	Type       string   `json:"type"`
	ProductID  string   `json:"productId,omitempty"`
	DurationMs *int64   `json:"durationMs,omitempty"`
	Depth      *float64 `json:"depth,omitempty"`
	Layer      string   `json:"layer,omitempty"`
	Ts         int64    `json:"ts"`
}
