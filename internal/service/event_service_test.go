package service

import (
	"testing"
	"time"

	"github.com/provnak/atelier/internal/model"
)

func validClaims() *model.SessionClaims {
	return &model.SessionClaims{
		SessionID: "session-1",
		SpaceID:   "space-1",
		BrandID:   "brand-1",
	}
}

func validReq(events []model.RawEvent) *model.EventBatchRequest {
	return &model.EventBatchRequest{
		SessionID: "session-1",
		SpaceID:   "space-1",
		BrandID:   "brand-1",
		Events:    events,
	}
}

func ptrInt64(v int64) *int64     { return &v }
func ptrFloat(v float64) *float64 { return &v }

func TestValidateBatch_AcceptsValidBatch(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	ts := now.UnixMilli()

	req := validReq([]model.RawEvent{
		{Type: model.EventTypeDwell, ProductID: "p1", DurationMs: ptrInt64(2400), Ts: ts},
		{Type: model.EventTypeZoom, ProductID: "p1", Depth: ptrFloat(2.1), Ts: ts},
		{Type: model.EventTypeCardLayer, ProductID: "p1", Layer: "detail", Ts: ts},
		{Type: model.EventTypeSessionStart, Ts: ts},
		{Type: model.EventTypeSessionEnd, Ts: ts},
	})
	raw := []map[string]any{{}, {}, {}, {}, {}}

	if err := svc.ValidateBatch(req, validClaims(), raw, now); err != nil {
		t.Fatalf("expected valid batch to pass, got error: %v", err)
	}
}

func TestValidateBatch_RejectsSessionIDMismatch(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: now.UnixMilli()}})
	req.SessionID = "wrong-session"

	err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now)
	if err == nil {
		t.Fatal("expected error for sessionId mismatch")
	}
}

func TestValidateBatch_RejectsSpaceIDMismatch(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: now.UnixMilli()}})
	req.SpaceID = "wrong-space"

	if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
		t.Fatal("expected error for spaceId mismatch")
	}
}

func TestValidateBatch_RejectsBrandIDMismatch(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: now.UnixMilli()}})
	req.BrandID = "wrong-brand"

	if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
		t.Fatal("expected error for brandId mismatch")
	}
}

func TestValidateBatch_RejectsTooManyEvents(t *testing.T) {
	svc := &EventService{}
	now := time.Now()

	events := make([]model.RawEvent, 101)
	raw := make([]map[string]any, 101)
	for i := range events {
		events[i] = model.RawEvent{Type: model.EventTypeSessionStart, Ts: now.UnixMilli()}
		raw[i] = map[string]any{}
	}
	req := validReq(events)

	if err := svc.ValidateBatch(req, validClaims(), raw, now); err == nil {
		t.Fatal("expected error for batch exceeding 100 events")
	}
}

func TestValidateBatch_RejectsInvalidType(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	req := validReq([]model.RawEvent{{Type: "not-a-real-type", Ts: now.UnixMilli()}})

	if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
		t.Fatal("expected error for invalid event type")
	}
}

func TestValidateBatch_RejectsStaleTimestamp(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	staleTs := now.Add(-3 * time.Minute).UnixMilli()
	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: staleTs}})

	if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
		t.Fatal("expected error for ts older than 2 minutes")
	}
}

func TestValidateBatch_RejectsFutureTimestamp(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	futureTs := now.Add(3 * time.Minute).UnixMilli()
	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: futureTs}})

	if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
		t.Fatal("expected error for implausible future ts")
	}
}

func TestValidateBatch_DwellRequiresPositiveDuration(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	ts := now.UnixMilli()

	cases := []*int64{nil, ptrInt64(0), ptrInt64(-5)}
	for _, d := range cases {
		req := validReq([]model.RawEvent{{Type: model.EventTypeDwell, ProductID: "p1", DurationMs: d, Ts: ts}})
		if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
			t.Fatalf("expected error for dwell with durationMs=%v", d)
		}
	}
}

func TestValidateBatch_ZoomRequiresDepthInRange(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	ts := now.UnixMilli()

	cases := []*float64{nil, ptrFloat(-1), ptrFloat(101)}
	for _, depth := range cases {
		req := validReq([]model.RawEvent{{Type: model.EventTypeZoom, ProductID: "p1", Depth: depth, Ts: ts}})
		if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
			t.Fatalf("expected error for zoom with depth=%v", depth)
		}
	}
}

func TestValidateBatch_CardLayerRequiresAllowedValue(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	ts := now.UnixMilli()

	req := validReq([]model.RawEvent{{Type: model.EventTypeCardLayer, ProductID: "p1", Layer: "nonsense", Ts: ts}})
	if err := svc.ValidateBatch(req, validClaims(), []map[string]any{{}}, now); err == nil {
		t.Fatal("expected error for invalid card_layer value")
	}
}

func TestValidateBatch_RejectsForbiddenFieldTopLevel(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	ts := now.UnixMilli()

	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: ts}})
	raw := []map[string]any{{"x": 1.23}}

	if err := svc.ValidateBatch(req, validClaims(), raw, now); err == nil {
		t.Fatal("expected error for forbidden top-level field 'x'")
	}
}

func TestValidateBatch_RejectsForbiddenFieldNested(t *testing.T) {
	svc := &EventService{}
	now := time.Now()
	ts := now.UnixMilli()

	req := validReq([]model.RawEvent{{Type: model.EventTypeSessionStart, Ts: ts}})
	raw := []map[string]any{{"meta": map[string]any{"landmarks": []any{1, 2, 3}}}}

	if err := svc.ValidateBatch(req, validClaims(), raw, now); err == nil {
		t.Fatal("expected error for forbidden nested field 'landmarks'")
	}
}

func TestFindForbiddenField_DetectsEachName(t *testing.T) {
	for name := range model.ForbiddenFieldNames {
		obj := map[string]any{name: "anything"}
		if got := findForbiddenField(obj); got != name {
			t.Errorf("findForbiddenField(%q) = %q, want %q", name, got, name)
		}
	}
}

func TestFindForbiddenField_AllowsCleanEvent(t *testing.T) {
	obj := map[string]any{
		"type":       "dwell",
		"productId":  "p1",
		"durationMs": float64(2400),
		"ts":         float64(1718784000000),
	}
	if got := findForbiddenField(obj); got != "" {
		t.Errorf("findForbiddenField on clean event = %q, want \"\"", got)
	}
}
