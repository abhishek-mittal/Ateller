# Service Spec — space-api

**Port:** 8001  
**Purpose:** Serves fully-resolved space JSON configs to the Three.js renderer. Highest-traffic service. Public read — no brand auth required.  
**Skill file:** `.claude/agents/go-services.md`

---

## What this service does

When a customer opens an Atelier space URL, the Three.js renderer makes a single call to space-api and receives everything it needs to build the scene: environment config, product placements, card content, gesture settings, and analytics flags. Nothing else is fetched to initialise the space.

---

## Endpoints

### GET /spaces/:spaceId
Returns the full space config for a published space.

**Auth:** None. Public.  
**Cache:** Valkey key `brand:{brandId}:space:{spaceId}:config`, TTL 5 minutes. Invalidated when brand publishes a change.

**Success response (200):**
```json
{
  "version": "1",
  "meta": {
    "brandId": "uuid",
    "spaceId": "uuid",
    "slug": "maison-lumiere",
    "name": "Maison Lumière — Spring Collection",
    "locale": "en",
    "currency": "EUR"
  },
  "environment": {
    "mood": "evening-boutique",
    "bounds": { "x": [-5, 5], "y": [-2, 2], "z": [-5, 5] },
    "lights": []
  },
  "products": [ { "id": "uuid", "slug": "le-sac-noir", "assetId": "uuid", "placement": {}, "card": {} } ],
  "navigation": { "smoothingFactor": 0.12, "smoothingFrames": 8, "fovDefault": 60 },
  "analytics": { "enabled": true, "consentRequired": true }
}
```

**Error responses:**
- `404` — space not found or not published
- `500` — database or cache failure

**Rules:**
- Only return spaces with `status = 'published'`
- Resolve all product card content inline — renderer makes no follow-up calls
- If cache hit: return cached config directly, skip DB
- If cache miss: fetch from DB, write to Valkey, return

---

### GET /spaces/:spaceId/products
Returns the product list for a space (lightweight — no card content, for admin use).

**Auth:** None. Public.

**Success response (200):**
```json
[
  { "id": "uuid", "slug": "le-sac-noir", "name": "Le Sac Noir", "status": "active" }
]
```

---

### GET /spaces/:spaceId/products/:productId
Returns a single product config including all card layer content.

**Auth:** None. Public.

---

### POST /spaces/:spaceId/session
Issues an anonymous session token when a customer loads a space. This token is used to sign event-ingress payloads.

**Auth:** None. Public.  
**Rate limit:** 20 requests per minute per IP.

**Response (200):**
```json
{ "sessionToken": "signed-jwt-string", "expiresIn": 1800 }
```

Session token contains: `session_id` (random UUID), `space_id`, `brand_id`, `iat`, `exp`. No PII.  
Stored in Valkey: `session:{sessionId}:token` with 30-minute TTL.

---

### GET /health
Returns 200 with `{ "status": "ok" }`. No auth. Used by the container orchestrator's health checks (Docker Compose locally; whichever managed compute service is chosen for cloud deployment).

---

## Internal logic

### Cache invalidation
When brand-api publishes a space change, it must delete the Valkey key `brand:{brandId}:space:{spaceId}:config`. space-api will re-fetch from DB on next request.

### Space resolution
Before returning, space-api must:
1. Confirm `spaces.status = 'published'`
2. Join products and their card config (stored in `products.config` JSONB)
3. Merge `spaces.config` JSONB into the response shape defined in `docs/03-experience/SPACE-SCHEMA.md`
4. Omit any product with `status != 'active'`

---

## Environment variables required

```
DATABASE_URL        PostgreSQL connection string (via pgBouncer)
VALKEY_URL          Valkey connection string
SESSION_JWT_SECRET  Secret for signing session tokens
PORT                8001
```

---

## What you never do in this service

- Never require auth for GET /spaces/* — these are public customer-facing endpoints
- Never return unpublished or archived spaces
- Never expose internal DB IDs beyond what the schema specifies
- Never skip the cache write on a cache miss
- Never issue session tokens without rate limiting
