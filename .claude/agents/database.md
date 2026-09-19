---
name: database
description: Use when working on PostgreSQL schema, TimescaleDB analytics tables, goose migrations, Valkey key patterns, or pgBouncer connection rules.
---

# Atelier — Agent Skill: Database & Migrations

> Load this skill when working on PostgreSQL schema, TimescaleDB analytics, migrations, or Valkey caching.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot

---

## Databases In Play

| Store | Technology | Purpose |
|---|---|---|
| Primary | PostgreSQL 16 + pgBouncer | Brands, spaces, products, assets, auth |
| Analytics | TimescaleDB (Postgres extension) | Time-series event data — dwell, zoom, gestures |
| Cache | Valkey 7 | Session tokens, rate limiting, event buffer before flush |

---

## PostgreSQL — Schema Rules

### Multi-tenancy is enforced at schema level

Every brand-owned table has a `brand_id UUID` column with a foreign key to `brands(id)`. Row-level security is enabled on every such table. Application code also enforces brand_id filtering — both layers.

```sql
-- Pattern for every brand-owned table
ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;

CREATE POLICY {table}_brand_isolation ON {table}
  USING (brand_id = current_setting('app.current_brand_id')::UUID);
```

The application sets `app.current_brand_id` at the start of every transaction for authenticated brand requests.

### Full Schema

```sql
-- ========================
-- BRANDS (tenants)
-- ========================
CREATE TABLE brands (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  plan        TEXT NOT NULL DEFAULT 'starter', -- starter | pro | enterprise
  status      TEXT NOT NULL DEFAULT 'active',  -- active | suspended
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ========================
-- BRAND USERS (admin accounts)
-- ========================
CREATE TABLE brand_users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  email       TEXT UNIQUE NOT NULL,
  password    TEXT NOT NULL,       -- bcrypt, cost 12
  role        TEXT NOT NULL DEFAULT 'admin',
  last_login  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX brand_users_brand_id ON brand_users(brand_id);

-- ========================
-- SPACES
-- ========================
CREATE TABLE spaces (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft', -- draft | published | archived
  mood        TEXT NOT NULL DEFAULT 'evening-boutique',
  config      JSONB NOT NULL DEFAULT '{}',
  published_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(brand_id, slug)
);
ALTER TABLE spaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY spaces_brand_isolation ON spaces USING (brand_id = current_setting('app.current_brand_id')::UUID);
CREATE INDEX spaces_brand_id ON spaces(brand_id);
CREATE INDEX spaces_status ON spaces(status) WHERE status = 'published';

-- ========================
-- PRODUCTS
-- ========================
CREATE TABLE products (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  space_id    UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  name        TEXT NOT NULL,
  config      JSONB NOT NULL DEFAULT '{}', -- placement, card layers, interaction config
  status      TEXT NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(space_id, slug)
);
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
CREATE POLICY products_brand_isolation ON products USING (brand_id = current_setting('app.current_brand_id')::UUID);
CREATE INDEX products_space_id ON products(space_id);

-- ========================
-- ASSETS (GLB files)
-- ========================
CREATE TABLE assets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id     UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  product_id   UUID REFERENCES products(id) ON DELETE SET NULL,
  filename     TEXT NOT NULL,
  r2_key       TEXT NOT NULL,          -- full R2 object key
  r2_key_lod0  TEXT,                   -- LOD0 key (generated)
  r2_key_lod1  TEXT,                   -- LOD1 key (generated)
  r2_key_lod2  TEXT,                   -- LOD2 key (generated, original quality)
  status       TEXT NOT NULL DEFAULT 'processing', -- processing | ready | error
  size_bytes   BIGINT,
  error_msg    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY assets_brand_isolation ON assets USING (brand_id = current_setting('app.current_brand_id')::UUID);
```

---

## TimescaleDB — Analytics Schema

```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- ========================
-- SESSION EVENTS
-- ========================
CREATE TABLE session_events (
  time         TIMESTAMPTZ NOT NULL,
  session_id   UUID NOT NULL,
  brand_id     UUID NOT NULL,
  space_id     UUID NOT NULL,
  product_id   TEXT,          -- nullable, not all events are product-scoped
  event_type   TEXT NOT NULL, -- dwell | zoom | card_layer | pan | session_start | session_end
  value_ms     INTEGER,       -- for dwell: duration in ms
  value_float  FLOAT,         -- for zoom: camera depth
  value_text   TEXT,          -- for card_layer: 'initial' | 'detail' | 'deep'
  metadata     JSONB
);

-- Convert to hypertable (TimescaleDB — partitions by time automatically)
SELECT create_hypertable('session_events', 'time');

-- Indexes for common query patterns
CREATE INDEX ON session_events (brand_id, time DESC);
CREATE INDEX ON session_events (space_id, product_id, event_type, time DESC);

-- ========================
-- CONTINUOUS AGGREGATE: Daily product dwell
-- ========================
CREATE MATERIALIZED VIEW product_dwell_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id,
  space_id,
  product_id,
  COUNT(*)                   AS dwell_count,
  AVG(value_ms)              AS avg_dwell_ms,
  MAX(value_ms)              AS max_dwell_ms,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY value_ms) AS median_dwell_ms
FROM session_events
WHERE event_type = 'dwell'
  AND product_id IS NOT NULL
GROUP BY bucket, brand_id, space_id, product_id
WITH NO DATA;

-- Refresh policy: update daily aggregate every hour
SELECT add_continuous_aggregate_policy('product_dwell_daily',
  start_offset => INTERVAL '3 days',
  end_offset   => INTERVAL '1 hour',
  schedule_interval => INTERVAL '1 hour'
);

-- ========================
-- CONTINUOUS AGGREGATE: Daily session counts
-- ========================
CREATE MATERIALIZED VIEW session_counts_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id,
  space_id,
  COUNT(DISTINCT session_id) AS session_count
FROM session_events
WHERE event_type = 'session_start'
GROUP BY bucket, brand_id, space_id
WITH NO DATA;
```

---

## Valkey — Key Schema

All keys are namespaced. Never write a key without namespace prefix.

| Key Pattern | TTL | Purpose |
|---|---|---|
| `brand:{brandId}:session:{token}` | 1 hour | Brand admin JWT session |
| `brand:{brandId}:space:{spaceId}:config` | 5 min | Cached space JSON config |
| `brand:{brandId}:rate:{ip}` | 1 min | Rate limit counter |
| `event:buffer:{batchId}` | 2 min | Event batch awaiting flush |
| `session:{sessionId}:token` | 30 min | Customer session token (anonymous) |

---

## Migration Rules

- Migrations live in `/migrations/` — sequentially numbered: `0001_initial.up.sql`, `0001_initial.down.sql`
- Every `up` migration must have a corresponding `down` migration
- Never edit a migration after it has been merged to main
- Never use `CASCADE` in a `DROP` statement in a migration — always be explicit
- Schema changes that remove columns: deprecate first (keep column, stop writing), remove in a later migration after all code is deployed
- Use `goose` as the migration runner

---

## What You Never Do

- Never query a brand-owned table without a `brand_id` filter
- Never use positional parameters `$1` — use named parameters with pgx
- Never edit a migration that has been merged
- Never store raw event coordinates or landmark data in TimescaleDB — analytics only
- Never write to Valkey without a namespace prefix and TTL
- Never run DDL (ALTER TABLE, CREATE INDEX) in the application at startup — migrations only
