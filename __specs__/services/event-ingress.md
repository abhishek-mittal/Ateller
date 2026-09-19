# Service Spec — event-ingress

**Port:** 8003  
**Purpose:** High-throughput anonymous event collection. Buffers gesture/dwell events in Valkey, flushes in batches to TimescaleDB. No brand auth — customers are anonymous.  
**Skill file:** `.claude/agents/go-services.md` + `.claude/agents/database.md`

---

## What this service does

As customers navigate a space, the gesture engine emits analytics events (dwell time, zoom depth, card layer reached). The frontend batches these every 10 seconds and POSTs them here. event-ingress validates the session token, writes events to a Valkey buffer, and a background goroutine flushes the buffer to TimescaleDB every 30 seconds. This decouples write throughput from DB write latency.

---

## Endpoints

### POST /events/batch
Accepts a batch of events from the frontend. The only write endpoint.

**Auth:** Signed session token in `Authorization: Bearer {sessionToken}` header.  
Session token is issued by space-api's `POST /spaces/:spaceId/session` endpoint.  
Validate: signature, expiry, `space_id` and `brand_id` claims match the payload.

**Rate limit:** 60 requests per minute per session token (Valkey counter).

**Request body:**
```json
{
  "sessionId": "uuid",
  "spaceId": "uuid",
  "brandId": "uuid",
  "events": [
    {
      "type": "dwell",
      "productId": "uuid",
      "durationMs": 2400,
      "ts": 1718784000000
    },
    {
      "type": "zoom",
      "productId": "uuid",
      "depth": 2.1,
      "ts": 1718784002000
    },
    {
      "type": "card_layer",
      "productId": "uuid",
      "layer": "detail",
      "ts": 1718784005000
    },
    {
      "type": "session_start",
      "ts": 1718784000000
    },
    {
      "type": "session_end",
      "ts": 1718784060000
    }
  ]
}
```

**Validation rules:**
- `sessionId` must match the token's `session_id` claim
- `spaceId` must match the token's `space_id` claim
- `brandId` must match the token's `brand_id` claim
- `events` array: max 100 events per batch
- `type` must be one of: `dwell`, `zoom`, `card_layer`, `pan`, `session_start`, `session_end`
- `ts` must be within the last 2 minutes (prevents replay of old batches)
- For `dwell` events: `durationMs` required, must be positive integer
- For `zoom` events: `depth` required, must be float between 0 and 100
- For `card_layer` events: `layer` required, must be `initial`, `detail`, or `deep`

**On valid request:**
1. Write events to Valkey buffer: `event:buffer:{batchId}` (JSON array), TTL 2 minutes
2. Return 202 immediately — do not wait for DB write

**On invalid request:**
- `401` — invalid or expired session token
- `400` — validation failure with field-level errors
- `429` — rate limit exceeded

**Success response (202):**
```json
{ "accepted": 5 }
```

---

### GET /health
200 `{ "status": "ok" }`. No auth.

---

## Background flush worker

A goroutine runs continuously. Every 30 seconds:
1. Scan Valkey for keys matching `event:buffer:*`
2. For each batch: parse events, insert into `session_events` TimescaleDB table
3. Delete the Valkey key after successful insert
4. On insert failure: log error with zerolog, leave key in Valkey (will retry next cycle)
5. On Valkey scan failure: log error, continue (do not crash)

Batch insert SQL — insert all events in a batch as a single multi-row insert for throughput. Use `pgx` `CopyFrom` for maximum write performance.

---

## What never reaches this service

- Camera coordinates
- MediaPipe landmark data
- Hand positions or gesture vectors
- Any data that could identify the customer
- IP addresses (strip at Cloudflare edge before forwarding)

---

## TimescaleDB table (reference)

```sql
CREATE TABLE session_events (
  time        TIMESTAMPTZ NOT NULL,
  session_id  UUID NOT NULL,
  brand_id    UUID NOT NULL,
  space_id    UUID NOT NULL,
  product_id  TEXT,
  event_type  TEXT NOT NULL,
  value_ms    INTEGER,
  value_float FLOAT,
  value_text  TEXT,
  metadata    JSONB
);
SELECT create_hypertable('session_events', 'time');
```

Map event fields to columns:
- `dwell.durationMs` → `value_ms`
- `zoom.depth` → `value_float`
- `card_layer.layer` → `value_text`
- `ts` (epoch ms) → `time` (convert to TIMESTAMPTZ)

---

## Environment variables required

```
TIMESCALEDB_URL     TimescaleDB connection string (can be same Postgres instance with extension)
VALKEY_URL          Valkey connection string
SESSION_JWT_SECRET  Same secret used by space-api to sign session tokens
FLUSH_INTERVAL_SEC  Seconds between buffer flushes (default: 30)
PORT                8003
```

---

## What you never do in this service

- Never write landmark or coordinate data to TimescaleDB
- Never block the HTTP response waiting for DB write
- Never trust brandId or spaceId from the request body alone — verify against session token claims
- Never store session data that could re-identify an anonymous customer
- Never skip rate limiting on the batch endpoint
