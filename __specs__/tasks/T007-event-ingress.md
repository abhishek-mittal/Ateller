# T007 — event-ingress Service

**Depends on:** T001, T002, T003  
**Agent skills:** `.claude/agents/go-services.md` + `.claude/agents/database.md`  
**Service spec:** `__specs__/services/event-ingress.md`

---

## What to build

The full event-ingress service: the batch endpoint, session token validation, Valkey buffering, and the background flush goroutine that writes to TimescaleDB.

---

## POST /events/batch

1. Extract session token from `Authorization: Bearer {token}` header
2. Validate JWT: signature, expiry, extract claims (`session_id`, `space_id`, `brand_id`)
3. Parse request body (JSON)
4. Validate:
   - `sessionId` matches token `session_id` claim
   - `spaceId` matches token `space_id` claim
   - `brandId` matches token `brand_id` claim
   - `events` array length ≤ 100
   - Each event `type` is one of the allowed values
   - Each event `ts` is within the last 2 minutes (prevent replays)
   - Type-specific field checks (durationMs for dwell, depth for zoom, layer for card_layer)
5. Check rate limit: Valkey `rate:events:{sessionId}`, max 60/min. Return 429 if exceeded.
6. Generate `batchId` (UUID)
7. Write full batch to Valkey: key `event:buffer:{batchId}`, value = JSON string of events, TTL 2 minutes
8. Return 202: `{ "accepted": len(events) }`

**Important:** Never touch TimescaleDB in this handler. The response must be fast.

---

## Flush worker

One goroutine, started at service init. Runs a ticker every 30 seconds (configurable via `FLUSH_INTERVAL_SEC`).

Each tick:
1. Scan Valkey for all keys matching `event:buffer:*`
2. For each key:
   a. Get and parse the JSON array of events
   b. Build a `pgx.CopyFromRows` batch for `session_events` table
   c. Map event fields to columns:
      - `time` = `ts` (ms epoch) converted to TIMESTAMPTZ
      - `session_id`, `space_id`, `brand_id`, `product_id` from event/batch
      - `event_type` = event `type`
      - `value_ms` = `durationMs` (dwell events)
      - `value_float` = `depth` (zoom events)
      - `value_text` = `layer` (card_layer events)
   d. Execute CopyFrom insert into TimescaleDB
   e. On success: delete Valkey key
   f. On failure: log error, leave key (retry next tick)
3. Log summary: how many batches flushed, how many events, how long it took

---

## What is never stored

- Coordinates, positions, vectors
- Landmark data
- Customer identifiers
- IP addresses

If any event in a batch contains a field named `x`, `y`, `z`, `landmarks`, `coordinates`, or `position` — reject the entire batch with 400.

---

## Acceptance criteria

- POST a valid event batch → 202 response, batch appears in Valkey
- POST with invalid session token → 401
- POST with mismatched sessionId/spaceId → 400
- POST with event `ts` older than 2 minutes → 400
- After flush interval: events appear in `session_events` TimescaleDB table
- Valkey key deleted after successful flush
- Failed DB flush: key remains in Valkey, error logged, next tick retries
- 61st batch from same session in 1 minute → 429
