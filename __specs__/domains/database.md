# Domain Spec — Database & Migrations

**Location:** `/migrations/`, `/internal/store/`  
**Skill file:** `.claude/agents/database.md`

---

## What this covers

PostgreSQL schema with row-level security for multi-tenancy, TimescaleDB for analytics, Valkey key design, pgBouncer connection rules, and migration conventions. Every service that touches data reads this spec.

---

## Migration rules

- Tool: `goose` (installed as a Go tool dependency)
- Files: `/migrations/000N_description.up.sql` and `/migrations/000N_description.down.sql`
- Numbering: 4-digit zero-padded sequential
- Never edit a migration after it has been merged to main
- Every `up` must have a `down`
- Never use `CASCADE DROP` in a down migration — be explicit about what you drop
- Never run DDL at application startup — migrations only

---

## Full PostgreSQL schema (in migration order)

### 0001_brands.up.sql
```sql
CREATE TABLE brands (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       TEXT UNIQUE NOT NULL,
  name       TEXT NOT NULL,
  plan       TEXT NOT NULL DEFAULT 'starter',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 0002_brand_users.up.sql
```sql
CREATE TABLE brand_users (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id   UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  email      TEXT UNIQUE NOT NULL,
  password   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'admin',
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX brand_users_brand_id ON brand_users(brand_id);
```

### 0003_spaces.up.sql
```sql
CREATE TABLE spaces (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id     UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  slug         TEXT NOT NULL,
  name         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',
  mood         TEXT NOT NULL DEFAULT 'evening-boutique',
  config       JSONB NOT NULL DEFAULT '{}',
  published_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(brand_id, slug)
);
ALTER TABLE spaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY spaces_brand_isolation ON spaces
  USING (brand_id = current_setting('app.current_brand_id')::UUID);
CREATE INDEX spaces_brand_id ON spaces(brand_id);
CREATE INDEX spaces_status ON spaces(status) WHERE status = 'published';
```

### 0004_products.up.sql
```sql
CREATE TABLE products (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id   UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  space_id   UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  slug       TEXT NOT NULL,
  name       TEXT NOT NULL,
  config     JSONB NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(space_id, slug)
);
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
CREATE POLICY products_brand_isolation ON products
  USING (brand_id = current_setting('app.current_brand_id')::UUID);
CREATE INDEX products_space_id ON products(space_id);
```

### 0005_assets.up.sql
```sql
CREATE TABLE assets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id     UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  product_id   UUID REFERENCES products(id) ON DELETE SET NULL,
  filename     TEXT NOT NULL,
  r2_key       TEXT NOT NULL,
  r2_key_lod0  TEXT,
  r2_key_lod1  TEXT,
  r2_key_lod2  TEXT,
  status       TEXT NOT NULL DEFAULT 'processing',
  size_bytes   BIGINT,
  error_msg    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY assets_brand_isolation ON assets
  USING (brand_id = current_setting('app.current_brand_id')::UUID);
```

### 0006_timescaledb.up.sql
```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;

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
CREATE INDEX ON session_events (brand_id, time DESC);
CREATE INDEX ON session_events (space_id, product_id, event_type, time DESC);

CREATE MATERIALIZED VIEW product_dwell_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id, space_id, product_id,
  COUNT(*) AS dwell_count,
  AVG(value_ms) AS avg_dwell_ms,
  MAX(value_ms) AS max_dwell_ms,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY value_ms) AS median_dwell_ms
FROM session_events
WHERE event_type = 'dwell' AND product_id IS NOT NULL
GROUP BY bucket, brand_id, space_id, product_id
WITH NO DATA;

SELECT add_continuous_aggregate_policy('product_dwell_daily',
  start_offset => INTERVAL '3 days',
  end_offset   => INTERVAL '1 hour',
  schedule_interval => INTERVAL '1 hour'
);

CREATE MATERIALIZED VIEW session_counts_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id, space_id,
  COUNT(DISTINCT session_id) AS session_count
FROM session_events
WHERE event_type = 'session_start'
GROUP BY bucket, brand_id, space_id
WITH NO DATA;
```

---

## pgBouncer rules

- Pool mode: **transaction** (not session — session mode breaks RLS `SET LOCAL`)
- Max client connections: 100 per service
- Max server connections: 10 per service (PostgreSQL handles the rest)
- Do NOT use `LISTEN/NOTIFY` — incompatible with transaction-mode pgBouncer
- Do NOT use `SET` for session-level config through pgBouncer — use `SET LOCAL` inside transactions only

To set RLS context in a transaction:
```go
tx, _ := pool.Begin(ctx)
tx.Exec(ctx, "SET LOCAL app.current_brand_id = $1", brandID)
// all queries within this tx are now RLS-scoped
tx.Commit(ctx)
```

---

## Valkey key schema

| Key | TTL | Purpose |
|---|---|---|
| `brand:{id}:session:{tokenId}` | 7 days | Refresh token existence check |
| `brand:{id}:space:{spaceId}:config` | 5 min | Cached space JSON |
| `brand:{id}:rate:{ip}` | 1 min | Rate limit counter |
| `brand:{id}:asset:{assetId}:lod{n}:url` | 55 min | Cached presigned R2 URL |
| `event:buffer:{batchId}` | 2 min | Event batch awaiting flush |
| `session:{sessionId}:token` | 30 min | Anonymous customer session |

All keys must include a namespace prefix. Never write a bare key.

---

## pgx query pattern

Always named parameters. Never positional `$1`. Never `fmt.Sprintf` SQL.

```go
rows, err := pool.Query(ctx,
  `SELECT id, name, config FROM spaces
   WHERE brand_id = @brand_id AND status = 'published'`,
  pgx.NamedArgs{"brand_id": brandID},
)
```

---

## What you never do

- Never query brand-owned tables without `brand_id` filter in the application layer (even with RLS — defence in depth)
- Never use `$1` positional params
- Never use an ORM
- Never edit a merged migration
- Never write DDL at app startup
- Never write to Valkey without a TTL
- Never use `LISTEN/NOTIFY` through pgBouncer
