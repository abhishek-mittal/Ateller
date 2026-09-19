# Atelier — Technical Specification

> Version: 0.1 · Status: Draft · Date: 2026-06-19
> Stack locked: 2026-06-19

---

## 1. System Overview

Atelier is a browser-native spatial commerce platform. The client runs WebGL rendering (Three.js) and on-device ML gesture tracking (MediaPipe) in the browser. Four Go microservices handle space configuration, asset delivery, event ingestion, and brand administration. All services sit behind Cloudflare for CDN, DDoS protection, and edge caching.

```
Browser (Three.js + MediaPipe + Svelte)
        ↓
Cloudflare CDN + Edge
        ↓
Go Services (Fiber)
        ↓
PostgreSQL + TimescaleDB + Valkey + R2
```

---

## 2. Tech Stack

### Client
| Concern | Technology | Version |
|---|---|---|
| 3D Renderer | Three.js | r165+ |
| Gesture Tracking | MediaPipe Hands + Face | Latest stable |
| UI Shell | Svelte | 5.x |
| Build Tool | Vite | 5.x |
| State Management | Zustand | 4.x |
| Asset Format | GLTF 2.0 / GLB | — |

### Edge
| Concern | Technology |
|---|---|
| CDN + DDoS + SSL | Cloudflare |
| Asset Storage | Cloudflare R2 |
| Rate Limiting | Cloudflare Rules |
| Edge Auth Checks | Cloudflare Workers |

### Backend (Go)
| Service | Router | Port | Primary Dependency |
|---|---|---|---|
| space-api | Fiber | 8001 | PostgreSQL, Valkey |
| asset-service | net/http | 8002 | R2, PostgreSQL |
| event-ingress | goroutines | 8003 | TimescaleDB, Valkey |
| brand-api | Fiber + JWT | 8004 | PostgreSQL, Valkey |

### Go Libraries
| Library | Purpose |
|---|---|
| gofiber/fiber v2 | HTTP routing (space-api, brand-api) |
| jackc/pgx/v5 | PostgreSQL driver |
| go-redis/redis v9 | Valkey client |
| rs/zerolog | Structured JSON logging |
| open-telemetry/otel-go | Distributed tracing |
| aws/aws-sdk-go-v2 | R2 (S3-compatible) client |

### Data
| Store | Technology | Purpose |
|---|---|---|
| Primary DB | PostgreSQL 16 + pgBouncer | Brands, spaces, products, auth |
| Cache | Valkey 7 | Sessions, rate limiting, event buffer |
| Analytics | TimescaleDB (Postgres extension) | Dwell time, gesture events, product signals |
| Asset Storage | Cloudflare R2 | GLB files, textures, thumbnails |

### Observability
| Concern | Technology |
|---|---|
| Metrics | Prometheus + Grafana |
| Tracing | OpenTelemetry |
| Logging | zerolog → structured JSON |

---

## 3. Go Services — Contracts

### 3.1 space-api (:8001)

Serves space configuration to the renderer. Highest traffic service.

**Endpoints:**

```
GET  /spaces/:spaceId              → Full space JSON config
GET  /spaces/:spaceId/products     → Product list for a space
GET  /spaces/:spaceId/products/:id → Single product config + card content
GET  /health                       → Health check
```

**Response shape — GET /spaces/:spaceId:**
```json
{
  "id": "lv-paris-ss26",
  "brand": "louis-vuitton",
  "name": "Maison Paris — Spring Summer 2026",
  "mood": "evening-boutique",
  "environment": { ... },
  "camera": { ... },
  "products": [ ... ],
  "space_elements": [ ... ],
  "analytics": { "enabled": true }
}
```

**Caching:** Space configs cached in Valkey with 5-minute TTL. Invalidated on brand publish action.

**Auth:** Public endpoint — no auth required for read. Brand-scoped by spaceId. Space must have `status: published`.

---

### 3.2 asset-service (:8002)

Handles brand asset uploads and serves presigned R2 URLs for GLB delivery.

**Endpoints:**

```
POST /assets/upload                → Brand uploads GLB file
GET  /assets/:assetId/url          → Get presigned R2 URL for renderer
GET  /assets/:assetId/status       → LOD generation status
DELETE /assets/:assetId            → Remove asset
GET  /health
```

**Upload flow:**
1. Brand POSTs GLB to asset-service
2. asset-service validates file (GLTF 2.0 compliance, size < 100MB)
3. Stores original in R2 under `brands/{brandId}/originals/`
4. Queues LOD generation job (goroutine worker pool)
5. LOD variants stored at `brands/{brandId}/lod/{assetId}-lod{0,1,2}.glb`
6. Returns assetId — brand polls `/status` until `ready`

**LOD levels:**
| Level | Polygon target | Use case |
|---|---|---|
| lod0 | < 5K polys | Initial load, distant view |
| lod1 | < 20K polys | Mid-range view |
| lod2 | Full quality | Close zoom, select state |

**Auth:** JWT required. Brand can only access their own assets.

---

### 3.3 event-ingress (:8003)

High-throughput event collection. Uses goroutine worker pool to buffer and batch-write to TimescaleDB.

**Endpoints:**

```
POST /events/batch                 → Accepts array of events
GET  /health
```

**Event payload:**
```json
{
  "sessionId": "uuid",
  "spaceId": "lv-paris-ss26",
  "brandId": "louis-vuitton",
  "events": [
    {
      "type": "dwell",
      "productId": "nf-mono-mm-noir",
      "durationMs": 2400,
      "ts": 1718784000000
    },
    {
      "type": "zoom",
      "productId": "nf-mono-mm-noir",
      "depth": 2.1,
      "ts": 1718784002000
    },
    {
      "type": "card_layer",
      "productId": "nf-mono-mm-noir",
      "layer": "detail",
      "ts": 1718784005000
    }
  ]
}
```

**Batching:** Client sends batches every 10 seconds or on session end. Server buffers in Valkey, flushes to TimescaleDB every 30 seconds.

**Auth:** Signed session token (issued by space-api on space load). No brand auth required — customers are anonymous.

---

### 3.4 brand-api (:8004)

Brand admin operations. Authentication, space management, analytics queries.

**Endpoints:**

```
POST /auth/login                   → Brand admin login → JWT
POST /auth/refresh                 → Refresh JWT

GET  /brand/spaces                 → List brand's spaces
POST /brand/spaces                 → Create new space
PUT  /brand/spaces/:id             → Update space config
POST /brand/spaces/:id/publish     → Publish space (makes it live)
POST /brand/spaces/:id/unpublish   → Take space offline

GET  /brand/analytics/dwell        → Dwell time per product (date range)
GET  /brand/analytics/zoom         → Zoom depth per product
GET  /brand/analytics/sessions     → Session count and completion rate
GET  /brand/analytics/cards        → Card layer engagement per product

GET  /health
```

**Auth:** JWT with brand_id claim. All routes scoped to authenticated brand only.

---

## 4. Database Schema

### 4.1 PostgreSQL (Transactional)

```sql
-- Brands (tenants)
CREATE TABLE brands (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  plan        TEXT NOT NULL DEFAULT 'starter',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Brand users (admin accounts)
CREATE TABLE brand_users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID REFERENCES brands(id) ON DELETE CASCADE,
  email       TEXT UNIQUE NOT NULL,
  password    TEXT NOT NULL, -- bcrypt
  role        TEXT NOT NULL DEFAULT 'admin',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Spaces
CREATE TABLE spaces (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID REFERENCES brands(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft', -- draft | published | archived
  config      JSONB NOT NULL DEFAULT '{}',   -- full space JSON
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(brand_id, slug)
);

-- Row-level security
ALTER TABLE spaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY spaces_brand_isolation ON spaces
  USING (brand_id = current_setting('app.current_brand_id')::UUID);

-- Products
CREATE TABLE products (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID REFERENCES brands(id) ON DELETE CASCADE,
  space_id    UUID REFERENCES spaces(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  config      JSONB NOT NULL DEFAULT '{}', -- placement, card content
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Assets
CREATE TABLE assets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id    UUID REFERENCES brands(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  r2_key      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'processing', -- processing | ready | error
  lod_ready   BOOLEAN DEFAULT FALSE,
  size_bytes  BIGINT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
```

### 4.2 TimescaleDB (Analytics)

```sql
-- Enable TimescaleDB
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- Session events
CREATE TABLE session_events (
  time        TIMESTAMPTZ NOT NULL,
  session_id  UUID NOT NULL,
  brand_id    UUID NOT NULL,
  space_id    UUID NOT NULL,
  product_id  TEXT,
  event_type  TEXT NOT NULL, -- dwell | zoom | card_layer | pan | session_start | session_end
  value_ms    INTEGER,       -- dwell duration
  value_float FLOAT,         -- zoom depth
  value_text  TEXT,          -- card layer name
  metadata    JSONB
);

SELECT create_hypertable('session_events', 'time');

-- Indexes
CREATE INDEX ON session_events (brand_id, time DESC);
CREATE INDEX ON session_events (space_id, product_id, event_type, time DESC);

-- Continuous aggregate for brand dashboard
CREATE MATERIALIZED VIEW product_dwell_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id,
  space_id,
  product_id,
  COUNT(*) AS dwell_count,
  AVG(value_ms) AS avg_dwell_ms,
  MAX(value_ms) AS max_dwell_ms
FROM session_events
WHERE event_type = 'dwell'
GROUP BY bucket, brand_id, space_id, product_id;
```

---

## 5. Space JSON Schema

Full reference: `docs/03-experience/SPACE-SCHEMA.md`

Top-level shape:
```json
{
  "space": {
    "id": "string",
    "brand": "string",
    "name": "string",
    "mood": "evening-boutique | daylight-atelier | gallery-white | night-vault",
    "environment": { "lighting": {}, "background": {}, "fog": {} },
    "camera": { "start": {}, "bounds": {}, "gestureMapping": {} },
    "products": [ { "id": "", "placement": {}, "asset": {}, "card": {}, "interaction": {} } ],
    "space_elements": [ { "type": "", "asset": "", "position": [], "rotation": [] } ],
    "analytics": { "enabled": true }
  }
}
```

---

## 6. Gesture Engine Specification

### 6.1 Input
MediaPipe Hands model outputs 21 landmarks per hand at ~30fps. MediaPipe Face model outputs 468 face landmarks.

### 6.2 Gesture Intent Classification

| Intent | Detection Logic | Confidence Threshold |
|---|---|---|
| Pan | Palm open, wrist velocity > threshold in X/Y | 0.85 |
| Zoom In | Both hands detected, distance between wrists increasing | 0.80 |
| Zoom Out | Both hands detected, distance between wrists decreasing | 0.80 |
| Select | Index finger extended, others curled, held > 800ms | 0.90 |
| Deep Inspect | Thumb + index pinch, held > 1200ms | 0.90 |
| Idle | No confident gesture detected | — |

### 6.3 Smoothing
Rolling average over last 8 frames (≈267ms at 30fps). Prevents jitter without introducing noticeable lag.

```
smoothedPosition = (currentPosition × 0.12) + (previousSmoothed × 0.88)
```

Smoothing factor of 0.12 is configurable per space via `gestureMapping.smoothing`.

### 6.4 Coordinate Mapping
MediaPipe landmark coordinates (0–1 normalised) → Three.js camera delta:

```
panDeltaX = (palmX - previousPalmX) × panSensitivity × viewportWidth
panDeltaY = (palmY - previousPalmY) × panSensitivity × viewportHeight
```

Camera movement is applied to the Three.js camera's target position, not directly to position — prevents disorienting snapping.

### 6.5 Fallback
If MediaPipe confidence < 0.6 for > 500ms, gesture engine emits `idle` state. UI shows subtle "show your hand" prompt. Mouse/trackpad fallback mirrors gesture grammar exactly (drag = pan, scroll = zoom, click = select).

---

## 7. Asset Pipeline

```
Brand uploads GLB
      ↓
asset-service validates (GLTF 2.0, < 100MB, no embedded scripts)
      ↓
Original stored → R2: brands/{brandId}/originals/{assetId}.glb
      ↓
LOD generation (goroutine worker, uses gltf-transform via subprocess)
      ↓
LOD0 (5K poly) → R2: brands/{brandId}/lod/{assetId}-lod0.glb
LOD1 (20K poly) → R2: brands/{brandId}/lod/{assetId}-lod1.glb
LOD2 (full)     → R2: brands/{brandId}/lod/{assetId}-lod2.glb
      ↓
Cloudflare caches all LOD variants at edge
      ↓
Renderer requests LOD0 on load → LOD1 at mid zoom → LOD2 at close inspect
```

---

## 8. Multi-Tenancy Isolation

| Layer | Isolation Mechanism |
|---|---|
| Database | Row-level security on all brand-owned tables |
| R2 Storage | Separate key prefix per brand: `brands/{brandId}/` |
| Valkey | Key namespacing: `brand:{brandId}:*` |
| API | JWT brand_id claim validated on every request |
| Cloudflare | Rate limiting rules scoped per brand subdomain |
| Analytics | TimescaleDB queries always filtered by brand_id |

---

## 9. Deployment

- **Local dev/test (current):** Docker Compose, one container per service + Postgres (with TimescaleDB)
  + Valkey — this is the complete story today, no cloud account required
- **Future cloud deployment:** Terraform-provisioned infrastructure on a cloud provider not yet chosen
  (AWS, GCP, or Azure) — see `__specs__/tasks/T013-cloud-deploy.md` for the full provider-agnostic plan,
  the per-provider trade-offs (notably S3 API compatibility and managed TimescaleDB support), and the
  CI/CD shape once a provider is picked
- **R2 / object storage:** Cloudflare R2 in production today's local dev (via MinIO locally); the future
  cloud task may swap this for the chosen provider's native object storage, behind the same S3-API client
- **CDN:** Cloudflare (unchanged regardless of compute provider)

**Migration path:** Services are stateless, containerised, and independently deployable. Moving between
Docker Compose, a managed container service, or Kubernetes is an infrastructure config change, not a code
change — that portability is the reason app code talks to Postgres/Redis/S3 wire protocols directly
rather than any one platform's SDK.

---

## 10. Security Checklist

- [ ] Camera feed never transmitted to server (verifiable via browser network inspector)
- [ ] JWT tokens expire in 1 hour, refresh tokens in 7 days
- [ ] All R2 assets served via presigned URLs (time-limited, not public)
- [ ] pgBouncer connection pooling prevents connection exhaustion
- [ ] Input validation on all API endpoints (Fiber validator)
- [ ] CORS locked to brand's own domain + Atelier domains
- [ ] GDPR consent captured before session analytics begin
- [ ] Rate limiting on all public endpoints via Cloudflare
- [ ] Asset uploads scanned for malicious content before LOD generation
