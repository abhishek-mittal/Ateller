# Service Spec — brand-api

**Port:** 8004  
**Purpose:** Brand admin operations. Authentication, space management, analytics queries. All routes scoped to the authenticated brand — a brand can only see and modify its own data.  
**Skill file:** `.claude/agents/go-services.md` + `.claude/agents/privacy-security.md`

---

## What this service does

Brand admins (e.g. a digital team at a luxury house) log in, manage their spaces, upload products, and review analytics. Every route is protected by JWT. The `brand_id` claim in the JWT is the only trusted source of brand identity — it scopes every DB query.

---

## Auth

### POST /auth/login
Brand admin login.

**Auth:** None (public).  
**Rate limit:** 5 requests per 15 minutes per IP (Valkey counter).

**Request:**
```json
{ "email": "admin@brand.com", "password": "..." }
```

**Logic:**
1. Look up `brand_users` by email
2. Verify bcrypt password (cost 12)
3. On success: issue access token (JWT HS256, 1hr) + refresh token (JWT HS256, 7 days)
4. Store refresh token in Valkey: `brand:{brandId}:session:{tokenId}`, TTL 7 days
5. On failure: increment rate limit counter, return 401 (same message for wrong email or wrong password — no enumeration)

**Response (200):**
```json
{
  "accessToken": "jwt...",
  "refreshToken": "jwt...",
  "expiresIn": 3600
}
```

**JWT claims:**
```json
{ "brand_id": "uuid", "user_id": "uuid", "role": "admin", "iat": 0, "exp": 0 }
```

---

### POST /auth/refresh
Exchange refresh token for new access token.

**Request:** `{ "refreshToken": "jwt..." }`  
**Logic:** Validate refresh token, verify it exists in Valkey (not revoked), issue new access token.  
**Response:** Same shape as /auth/login but only `accessToken` and `expiresIn`.

---

### POST /auth/logout
Revoke refresh token.

**Auth:** JWT required.  
**Logic:** Delete Valkey key `brand:{brandId}:session:{tokenId}`.  
**Response:** 204.

---

## Space management

All space routes require JWT. All DB queries include `brand_id` from JWT claim.

### GET /brand/spaces
List all spaces for the authenticated brand.

**Response (200):**
```json
[
  { "id": "uuid", "slug": "maison-lumiere", "name": "...", "status": "draft | published | archived", "updatedAt": "..." }
]
```

---

### POST /brand/spaces
Create a new space.

**Request:**
```json
{ "slug": "maison-lumiere", "name": "Maison Lumière", "mood": "evening-boutique" }
```

**Validation:** `slug` alphanum+hyphens, 3–50 chars. Unique per brand. `mood` must be one of the four presets.  
**Response:** 201 with created space object.

---

### PUT /brand/spaces/:id
Update space config.

**Auth:** JWT. Space must belong to requesting brand.  
**Request:** Full or partial space config JSON (merged with existing).  
**Logic:** Validate config against SPACE-SCHEMA.md rules. Write to `spaces.config`. Update `spaces.updated_at`.  
**Side effect:** Invalidate Valkey cache key `brand:{brandId}:space:{spaceId}:config`.  
**Response:** 200 with updated space object.

---

### POST /brand/spaces/:id/publish
Make a space live (customers can now access it).

**Logic:**
1. Validate that all products in the space have assets with `status = 'ready'`
2. Set `spaces.status = 'published'`, `spaces.published_at = NOW()`
3. Invalidate Valkey cache for this space

**Error:** 422 if any product asset is not ready.  
**Response:** 200.

---

### POST /brand/spaces/:id/unpublish
Take a space offline.

**Logic:** Set `spaces.status = 'draft'`. Invalidate Valkey cache.  
**Response:** 200.

---

## Analytics

All analytics routes require JWT. All TimescaleDB queries filtered by `brand_id` from JWT.

### GET /brand/analytics/dwell?spaceId=&productId=&from=&to=
Dwell time per product over a date range.

**Response (200):**
```json
[
  {
    "productId": "uuid",
    "productName": "Le Sac Noir",
    "bucket": "2026-06-19",
    "dwellCount": 142,
    "avgDwellMs": 2300,
    "maxDwellMs": 8200,
    "medianDwellMs": 1900
  }
]
```

Source: `product_dwell_daily` continuous aggregate. Fall back to raw `session_events` for dates not yet aggregated.

---

### GET /brand/analytics/sessions?spaceId=&from=&to=
Session counts per day.

**Response:**
```json
[ { "bucket": "2026-06-19", "sessionCount": 48 } ]
```

Source: `session_counts_daily` continuous aggregate.

---

### GET /brand/analytics/cards?spaceId=&productId=&from=&to=
Card layer engagement — how many customers reached each card layer per product.

**Response:**
```json
[
  { "productId": "uuid", "layer": "initial", "count": 142 },
  { "productId": "uuid", "layer": "detail", "count": 67 },
  { "productId": "uuid", "layer": "deep", "count": 18 }
]
```

---

### GET /health
200 `{ "status": "ok" }`. No auth.

---

## Environment variables required

```
DATABASE_URL        PostgreSQL connection string (via pgBouncer)
TIMESCALEDB_URL     TimescaleDB connection string
VALKEY_URL          Valkey connection string
JWT_SECRET          For signing and verifying brand admin JWTs
PORT                8004
```

---

## What you never do in this service

- Never trust brand_id from the request body or URL params — JWT claim only
- Never return another brand's spaces, products, or analytics
- Never return password hashes in any response
- Never return stack traces to clients
- Never allow login without rate limiting
- Never issue tokens without setting expiry
