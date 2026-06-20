package service

import (
	"context"
	"errors"
	"time"

	"github.com/provnak/atelier/internal/model"
	"github.com/provnak/atelier/internal/store"
)

// defaultAnalyticsRangeDays is how far back "from" defaults to when the
// caller omits it, per the task spec ("from ... default: 30 days ago").
const defaultAnalyticsRangeDays = 30

// dateLayout is the expected format for the from/to query params (ISO date,
// e.g. "2026-06-19").
const dateLayout = "2006-01-02"

// ErrInvalidDateRange is returned when from/to cannot be parsed as ISO
// dates, or when from is after to.
var ErrInvalidDateRange = errors.New("invalid date range")

// AnalyticsService implements the business logic for brand-api's four
// analytics endpoints: parsing/defaulting the date range query params and
// delegating to the TimescaleDB store layer. brandID is always supplied by
// the handler from the validated JWT claim — never from a query param.
type AnalyticsService struct {
	store *store.AnalyticsStore
}

// NewAnalyticsService constructs an AnalyticsService.
func NewAnalyticsService(analyticsStore *store.AnalyticsStore) *AnalyticsService {
	return &AnalyticsService{store: analyticsStore}
}

// ParseDateRange parses the from/to query params into a [from, to] range,
// in UTC, with to set to the end of its calendar day so a same-day from/to
// pair is inclusive. Empty fromStr defaults to 30 days before today; empty
// toStr defaults to today.
func ParseDateRange(fromStr, toStr string) (time.Time, time.Time, error) {
	now := time.Now().UTC()

	from := now.AddDate(0, 0, -defaultAnalyticsRangeDays)
	if fromStr != "" {
		parsed, err := time.Parse(dateLayout, fromStr)
		if err != nil {
			return time.Time{}, time.Time{}, ErrInvalidDateRange
		}
		from = parsed.UTC()
	}

	to := now
	if toStr != "" {
		parsed, err := time.Parse(dateLayout, toStr)
		if err != nil {
			return time.Time{}, time.Time{}, ErrInvalidDateRange
		}
		to = parsed.UTC()
	}
	// Make "to" inclusive of its whole calendar day.
	to = to.Add(24*time.Hour - time.Nanosecond)

	if from.After(to) {
		return time.Time{}, time.Time{}, ErrInvalidDateRange
	}

	return from, to, nil
}

// GetDwell returns dwell stats for the brand's space, scoped to brandID.
func (s *AnalyticsService) GetDwell(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.DwellRow, error) {
	return s.store.GetDwell(ctx, brandID, spaceID, productID, from, to)
}

// GetSessionCounts returns session counts for the brand's space, scoped to brandID.
func (s *AnalyticsService) GetSessionCounts(ctx context.Context, brandID, spaceID string, from, to time.Time) ([]model.SessionCountRow, error) {
	return s.store.GetSessionCounts(ctx, brandID, spaceID, from, to)
}

// GetCardLayerCounts returns card layer engagement counts for the brand's space, scoped to brandID.
func (s *AnalyticsService) GetCardLayerCounts(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.CardLayerRow, error) {
	return s.store.GetCardLayerCounts(ctx, brandID, spaceID, productID, from, to)
}

// GetZoomStats returns zoom depth stats for the brand's space, scoped to brandID.
func (s *AnalyticsService) GetZoomStats(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.ZoomRow, error) {
	return s.store.GetZoomStats(ctx, brandID, spaceID, productID, from, to)
}
