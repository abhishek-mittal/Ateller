package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/provnak/atelier/internal/model"
)

// eventBufferTTL is how long a written event batch survives in Valkey
// before it would expire on its own if never flushed. The flush worker is
// expected to delete the key well before this on a successful insert.
const eventBufferTTL = 2 * time.Minute

// eventBufferKeyPrefix namespaces every Valkey key holding a batch of
// events awaiting flush to TimescaleDB.
const eventBufferKeyPrefix = "event:buffer:"

// rateLimitKeyPrefix namespaces the per-session batch rate-limit counter.
const rateLimitKeyPrefix = "rate:events:"

// EventStore is the cache (Valkey) and analytics database (TimescaleDB)
// access layer for event-ingress. No business logic (validation, claim
// checking) lives here — only buffering, rate limiting, and the flush
// insert.
type EventStore struct {
	cache *redis.Client
	pool  *pgxpool.Pool
}

// NewEventStore constructs an EventStore.
func NewEventStore(cache *redis.Client, pool *pgxpool.Pool) *EventStore {
	return &EventStore{cache: cache, pool: pool}
}

// eventBufferKey builds the Valkey key for a single buffered batch.
func eventBufferKey(batchID string) string {
	return eventBufferKeyPrefix + batchID
}

// rateLimitKey builds the Valkey key for a session's rolling batch counter.
func rateLimitKey(sessionID string) string {
	return rateLimitKeyPrefix + sessionID
}

// IncrRateLimit increments the per-session request counter for the current
// 1-minute fixed window and returns the count after incrementing. The
// caller compares this against the max-allowed threshold.
func (s *EventStore) IncrRateLimit(ctx context.Context, sessionID string, window time.Duration) (int64, error) {
	key := rateLimitKey(sessionID)

	count, err := s.cache.Incr(ctx, key).Result()
	if err != nil {
		return 0, fmt.Errorf("incr rate limit counter: %w", err)
	}

	if count == 1 {
		if err := s.cache.Expire(ctx, key, window).Err(); err != nil {
			return 0, fmt.Errorf("set rate limit ttl: %w", err)
		}
	}

	return count, nil
}

// WriteBatch writes a validated batch of events to Valkey under
// event:buffer:{batchId} as a JSON array, with a 2 minute TTL.
func (s *EventStore) WriteBatch(ctx context.Context, batchID string, payload []byte) error {
	key := eventBufferKey(batchID)
	if err := s.cache.Set(ctx, key, payload, eventBufferTTL).Err(); err != nil {
		return fmt.Errorf("write event buffer: %w", err)
	}
	return nil
}

// ScanBufferKeys returns all Valkey keys currently matching
// event:buffer:*. Uses SCAN (not KEYS) so it never blocks Valkey on a large
// keyspace.
func (s *EventStore) ScanBufferKeys(ctx context.Context) ([]string, error) {
	var keys []string
	iter := s.cache.Scan(ctx, 0, eventBufferKeyPrefix+"*", 100).Iterator()
	for iter.Next(ctx) {
		keys = append(keys, iter.Val())
	}
	if err := iter.Err(); err != nil {
		return nil, fmt.Errorf("scan event buffer keys: %w", err)
	}
	return keys, nil
}

// GetBatch reads the raw JSON payload stored at a buffer key. Returns
// redis.Nil if the key has expired since the scan (TTL race) — callers
// should treat that as "nothing to flush" rather than an error.
func (s *EventStore) GetBatch(ctx context.Context, key string) ([]byte, error) {
	val, err := s.cache.Get(ctx, key).Bytes()
	if err != nil {
		return nil, err
	}
	return val, nil
}

// DeleteBatch removes a buffer key after a successful flush.
func (s *EventStore) DeleteBatch(ctx context.Context, key string) error {
	if err := s.cache.Del(ctx, key).Err(); err != nil {
		return fmt.Errorf("delete event buffer key: %w", err)
	}
	return nil
}

// session_events column order used by both the CopyFrom call and
// eventsToCopyRows below — keeping them side by side avoids the classic
// "added a column, forgot to update the other list" bug.
var sessionEventsColumns = []string{
	"time", "session_id", "brand_id", "space_id", "product_id",
	"event_type", "value_ms", "value_float", "value_text",
}

// InsertBatch bulk-inserts a batch of buffered events into the
// session_events TimescaleDB hypertable using pgx CopyFrom for maximum
// write throughput. Returns the number of rows pgx reports as copied.
func (s *EventStore) InsertBatch(ctx context.Context, events []model.BufferedEvent) (int64, error) {
	if len(events) == 0 {
		return 0, nil
	}

	rows := make([][]any, 0, len(events))
	for _, e := range events {
		var productID any
		if e.ProductID != "" {
			productID = e.ProductID
		}

		rows = append(rows, []any{
			time.UnixMilli(e.Ts).UTC(),
			e.SessionID,
			e.BrandID,
			e.SpaceID,
			productID,
			e.Type,
			e.DurationMs,
			e.Depth,
			nullableString(e.Layer),
		})
	}

	n, err := s.pool.CopyFrom(
		ctx,
		pgx.Identifier{"session_events"},
		sessionEventsColumns,
		pgx.CopyFromRows(rows),
	)
	if err != nil {
		return 0, fmt.Errorf("copy from session_events: %w", err)
	}

	return n, nil
}

// nullableString returns nil for an empty string so pgx writes SQL NULL
// instead of an empty string into a nullable TEXT column.
func nullableString(s string) any {
	if s == "" {
		return nil
	}
	return s
}
