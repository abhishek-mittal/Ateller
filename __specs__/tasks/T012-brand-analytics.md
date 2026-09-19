# T012 — Brand Analytics Endpoints

**Depends on:** T004, T007  
**Agent skills:** `.claude/agents/go-services.md` + `.claude/agents/database.md`  
**Service spec:** `__specs__/services/brand-api.md` (analytics section)

---

## What to build

The four analytics endpoints in brand-api. These let brand admins see how their customers are engaging with products: dwell time, session counts, zoom behaviour, and card layer engagement.

---

## All four endpoints

Auth middleware required on all. All queries filtered by `brand_id` from JWT.

### GET /brand/analytics/dwell

Query params: `spaceId` (required), `productId` (optional), `from` (ISO date, default: 30 days ago), `to` (ISO date, default: today).

Query logic:
1. If date range is entirely in the past and within retention: use `product_dwell_daily` continuous aggregate
2. If date range includes the last hour (not yet aggregated): union with raw `session_events`

```sql
SELECT bucket, product_id, dwell_count, avg_dwell_ms, max_dwell_ms, median_dwell_ms
FROM product_dwell_daily
WHERE brand_id = @brand_id
  AND space_id = @space_id
  AND bucket BETWEEN @from AND @to
  AND (@product_id IS NULL OR product_id = @product_id)
ORDER BY bucket DESC
```

---

### GET /brand/analytics/sessions

Query params: `spaceId` (required), `from`, `to`.

```sql
SELECT bucket, session_count
FROM session_counts_daily
WHERE brand_id = @brand_id AND space_id = @space_id
  AND bucket BETWEEN @from AND @to
ORDER BY bucket DESC
```

---

### GET /brand/analytics/cards

Query params: `spaceId`, `productId`, `from`, `to`.

Raw query (no continuous aggregate yet for card layers):

```sql
SELECT product_id, value_text AS layer, COUNT(*) AS count
FROM session_events
WHERE brand_id = @brand_id
  AND space_id = @space_id
  AND event_type = 'card_layer'
  AND time BETWEEN @from AND @to
  AND (@product_id IS NULL OR product_id = @product_id)
GROUP BY product_id, value_text
```

---

### GET /brand/analytics/zoom

Query params: `spaceId`, `productId`, `from`, `to`.

```sql
SELECT product_id,
  AVG(value_float) AS avg_depth,
  COUNT(*) AS zoom_count
FROM session_events
WHERE brand_id = @brand_id
  AND space_id = @space_id
  AND event_type = 'zoom'
  AND time BETWEEN @from AND @to
GROUP BY product_id
```

---

## Store layer

Create `/internal/store/analytics_store.go` with one function per query. All take `brandID` as first parameter — it is never optional.

---

## Acceptance criteria

- All four endpoints return 401 without a valid JWT
- A brand's JWT cannot return another brand's analytics (test with two brands)
- Dwell endpoint returns data after T007 has flushed events to TimescaleDB
- Date range filtering works correctly (try a range that excludes test data — should return empty array, not error)
- All responses are arrays (empty array when no data, not null or 404)
