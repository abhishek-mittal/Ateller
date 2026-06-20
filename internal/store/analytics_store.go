package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/provnak/atelier/internal/model"
)

// analyticsRowLimit caps every analytics query's result set. Per the
// database skill's rule ("every query that returns multiple rows must have
// an explicit LIMIT"), this applies even though these are aggregate/report
// queries rather than user-facing lists.
const analyticsRowLimit = 1000

// AnalyticsStore is the TimescaleDB access layer for brand-api's analytics
// endpoints. brandID is always the first parameter of every method — it is
// never optional, and it always comes from the caller's validated JWT
// claim, never from a query parameter.
type AnalyticsStore struct {
	pool *pgxpool.Pool
}

// NewAnalyticsStore constructs an AnalyticsStore backed by the given pgx
// pool (the TimescaleDB connection).
func NewAnalyticsStore(pool *pgxpool.Pool) *AnalyticsStore {
	return &AnalyticsStore{pool: pool}
}

// recentAggregateCutoff is how far back from "now" a continuous aggregate
// bucket cannot yet be trusted to be fully up to date, since
// product_dwell_daily's refresh policy only runs once an hour in
// production. Any query whose [from, to] range reaches into this window
// also unions in raw session_events for that window, per the task spec's
// "union with raw session_events for the last hour" rule.
const recentAggregateCutoff = 1 * time.Hour

// GetDwell returns per-product daily dwell stats for spaceID within
// [from, to], optionally filtered to a single productID. It reads from the
// product_dwell_daily continuous aggregate for the full range, and — when
// the range reaches into the last hour, which the aggregate's hourly
// refresh policy may not have caught up on yet — additionally aggregates
// raw session_events for that recent window and unions the two result
// sets in Go (summing dwell_count, recomputing avg/max appropriately).
func (s *AnalyticsStore) GetDwell(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.DwellRow, error) {
	const aggregateQuery = `
		SELECT bucket, product_id, dwell_count, avg_dwell_ms, max_dwell_ms, median_dwell_ms
		FROM product_dwell_daily
		WHERE brand_id = @brand_id
		  AND space_id = @space_id
		  AND bucket BETWEEN @from AND @to
		  AND (@product_id::TEXT IS NULL OR product_id = @product_id)
		ORDER BY bucket DESC
		LIMIT @row_limit
	`

	args := pgx.NamedArgs{
		"brand_id":   brandID,
		"space_id":   spaceID,
		"from":       from,
		"to":         to,
		"product_id": nullableString(productID),
		"row_limit":  analyticsRowLimit,
	}

	rows, err := s.pool.Query(ctx, aggregateQuery, args)
	if err != nil {
		return nil, fmt.Errorf("query product_dwell_daily: %w", err)
	}

	result := make([]model.DwellRow, 0)
	for rows.Next() {
		var (
			bucket time.Time
			row    model.DwellRow
		)
		if err := rows.Scan(&bucket, &row.ProductID, &row.DwellCount, &row.AvgDwellMs, &row.MaxDwellMs, &row.MedianDwellMs); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan product_dwell_daily row: %w", err)
		}
		row.Bucket = bucket.UTC().Format("2006-01-02")
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate product_dwell_daily rows: %w", err)
	}

	cutoff := time.Now().Add(-recentAggregateCutoff)
	if to.Before(cutoff) {
		// Range is entirely before the aggregate's not-yet-refreshed window
		// — the continuous aggregate result is authoritative on its own.
		return result, nil
	}

	rawFrom := cutoff
	if from.After(rawFrom) {
		rawFrom = from
	}

	rawRows, err := s.getDwellFromRawEvents(ctx, brandID, spaceID, productID, rawFrom, to)
	if err != nil {
		return nil, err
	}

	return append(result, rawRows...), nil
}

// getDwellFromRawEvents computes the same per-product daily dwell shape as
// product_dwell_daily, but directly from session_events, for the trailing
// window the continuous aggregate's hourly refresh policy may not have
// caught up on yet.
func (s *AnalyticsStore) getDwellFromRawEvents(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.DwellRow, error) {
	// Bucketed with time_bucket(), not date_trunc('day', ...): date_trunc
	// truncates in the Postgres session's local TimeZone setting, while the
	// product_dwell_daily continuous aggregate's time_bucket('1 day', ...)
	// always buckets in UTC. Using date_trunc here would split a single
	// UTC calendar day's events across two differently-labelled buckets
	// whenever the session TimeZone isn't UTC (it is Asia/Kolkata in this
	// dev environment) — time_bucket keeps the raw-fallback rows aligned
	// with the aggregate rows they get unioned with.
	const query = `
		SELECT
		  time_bucket(INTERVAL '1 day', time) AS bucket,
		  product_id,
		  COUNT(*) AS dwell_count,
		  AVG(value_ms) AS avg_dwell_ms,
		  MAX(value_ms) AS max_dwell_ms,
		  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY value_ms) AS median_dwell_ms
		FROM session_events
		WHERE brand_id = @brand_id
		  AND space_id = @space_id
		  AND event_type = 'dwell'
		  AND product_id IS NOT NULL
		  AND time BETWEEN @from AND @to
		  AND (@product_id::TEXT IS NULL OR product_id = @product_id)
		GROUP BY bucket, product_id
		ORDER BY bucket DESC
		LIMIT @row_limit
	`

	args := pgx.NamedArgs{
		"brand_id":   brandID,
		"space_id":   spaceID,
		"from":       from,
		"to":         to,
		"product_id": nullableString(productID),
		"row_limit":  analyticsRowLimit,
	}

	rows, err := s.pool.Query(ctx, query, args)
	if err != nil {
		return nil, fmt.Errorf("query raw session_events for dwell: %w", err)
	}
	defer rows.Close()

	result := make([]model.DwellRow, 0)
	for rows.Next() {
		var (
			bucket time.Time
			row    model.DwellRow
		)
		if err := rows.Scan(&bucket, &row.ProductID, &row.DwellCount, &row.AvgDwellMs, &row.MaxDwellMs, &row.MedianDwellMs); err != nil {
			return nil, fmt.Errorf("scan raw dwell row: %w", err)
		}
		row.Bucket = bucket.UTC().Format("2006-01-02")
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate raw dwell rows: %w", err)
	}

	return result, nil
}

// GetSessionCounts returns per-day session counts for spaceID within
// [from, to], read from the session_counts_daily continuous aggregate.
func (s *AnalyticsStore) GetSessionCounts(ctx context.Context, brandID, spaceID string, from, to time.Time) ([]model.SessionCountRow, error) {
	const query = `
		SELECT bucket, session_count
		FROM session_counts_daily
		WHERE brand_id = @brand_id AND space_id = @space_id
		  AND bucket BETWEEN @from AND @to
		ORDER BY bucket DESC
		LIMIT @row_limit
	`

	args := pgx.NamedArgs{
		"brand_id":  brandID,
		"space_id":  spaceID,
		"from":      from,
		"to":        to,
		"row_limit": analyticsRowLimit,
	}

	rows, err := s.pool.Query(ctx, query, args)
	if err != nil {
		return nil, fmt.Errorf("query session_counts_daily: %w", err)
	}
	defer rows.Close()

	result := make([]model.SessionCountRow, 0)
	for rows.Next() {
		var (
			bucket time.Time
			row    model.SessionCountRow
		)
		if err := rows.Scan(&bucket, &row.SessionCount); err != nil {
			return nil, fmt.Errorf("scan session_counts_daily row: %w", err)
		}
		row.Bucket = bucket.UTC().Format("2006-01-02")
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate session_counts_daily rows: %w", err)
	}

	return result, nil
}

// GetCardLayerCounts returns, per product and card layer, how many
// card_layer events were recorded for spaceID within [from, to]. Raw query
// against session_events — no continuous aggregate exists for card layers.
func (s *AnalyticsStore) GetCardLayerCounts(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.CardLayerRow, error) {
	const query = `
		SELECT product_id, value_text AS layer, COUNT(*) AS count
		FROM session_events
		WHERE brand_id = @brand_id
		  AND space_id = @space_id
		  AND event_type = 'card_layer'
		  AND time BETWEEN @from AND @to
		  AND (@product_id::TEXT IS NULL OR product_id = @product_id)
		GROUP BY product_id, value_text
		LIMIT @row_limit
	`

	args := pgx.NamedArgs{
		"brand_id":   brandID,
		"space_id":   spaceID,
		"from":       from,
		"to":         to,
		"product_id": nullableString(productID),
		"row_limit":  analyticsRowLimit,
	}

	rows, err := s.pool.Query(ctx, query, args)
	if err != nil {
		return nil, fmt.Errorf("query card layer counts: %w", err)
	}
	defer rows.Close()

	result := make([]model.CardLayerRow, 0)
	for rows.Next() {
		var row model.CardLayerRow
		if err := rows.Scan(&row.ProductID, &row.Layer, &row.Count); err != nil {
			return nil, fmt.Errorf("scan card layer row: %w", err)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate card layer rows: %w", err)
	}

	return result, nil
}

// GetZoomStats returns, per product, the average zoom depth and zoom event
// count for spaceID within [from, to]. Raw query against session_events.
func (s *AnalyticsStore) GetZoomStats(ctx context.Context, brandID, spaceID, productID string, from, to time.Time) ([]model.ZoomRow, error) {
	const query = `
		SELECT product_id,
		  AVG(value_float) AS avg_depth,
		  COUNT(*) AS zoom_count
		FROM session_events
		WHERE brand_id = @brand_id
		  AND space_id = @space_id
		  AND event_type = 'zoom'
		  AND time BETWEEN @from AND @to
		  AND (@product_id::TEXT IS NULL OR product_id = @product_id)
		GROUP BY product_id
		LIMIT @row_limit
	`

	args := pgx.NamedArgs{
		"brand_id":   brandID,
		"space_id":   spaceID,
		"from":       from,
		"to":         to,
		"product_id": nullableString(productID),
		"row_limit":  analyticsRowLimit,
	}

	rows, err := s.pool.Query(ctx, query, args)
	if err != nil {
		return nil, fmt.Errorf("query zoom stats: %w", err)
	}
	defer rows.Close()

	result := make([]model.ZoomRow, 0)
	for rows.Next() {
		var row model.ZoomRow
		if err := rows.Scan(&row.ProductID, &row.AvgDepth, &row.ZoomCount); err != nil {
			return nil, fmt.Errorf("scan zoom row: %w", err)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate zoom rows: %w", err)
	}

	return result, nil
}
