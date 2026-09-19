# Service Spec — asset-service

**Port:** 8002  
**Purpose:** Handles brand GLB uploads, generates three LOD variants, stores all in Cloudflare R2, and issues presigned URLs to the renderer on demand.  
**Skill file:** `.claude/agents/go-services.md` + `.claude/agents/asset-pipeline.md`

---

## What this service does

Brands upload 3D product models (GLB format). asset-service validates the file, stores the original in R2, then asynchronously generates three quality levels (LOD0 low, LOD1 mid, LOD2 full). The renderer always fetches LOD variants via presigned R2 URLs — it never talks to this service directly during playback.

---

## Endpoints

### POST /assets/upload
Brand uploads a GLB file.

**Auth:** JWT required. `brand_id` extracted from JWT claim.  
**Content-Type:** `multipart/form-data`  
**Max file size:** 100MB  
**Rate limit:** 10 uploads per hour per brand (Valkey counter).

**Request fields:**
- `file` — the GLB binary
- `productId` (optional) — UUID of the product this asset belongs to

**Processing (synchronous part — must complete before response):**
1. Read file bytes from multipart
2. Validate: GLB magic bytes `0x46546C67`, size ≤ 100MB, no blocked GLTF extensions
3. Generate `assetId` (UUID)
4. Store original: R2 key `brands/{brandId}/originals/{assetId}.glb`
5. Write DB row: `assets` table, `status = 'processing'`
6. Enqueue LOD job to worker pool (non-blocking)

**Success response (202 Accepted):**
```json
{
  "assetId": "uuid",
  "status": "processing",
  "pollUrl": "/assets/{assetId}/status"
}
```

**Error responses:**
- `400` — validation failure (not GLB, too large, blocked extension)
- `401` — missing or invalid JWT
- `413` — file exceeds 100MB
- `429` — rate limit exceeded

---

### GET /assets/:assetId/status
Poll LOD generation progress.

**Auth:** JWT required. Asset must belong to requesting brand.

**Response (200):**
```json
{
  "assetId": "uuid",
  "status": "processing | ready | error",
  "lod": {
    "lod0": "ready | pending",
    "lod1": "ready | pending",
    "lod2": "ready | pending"
  },
  "errorMessage": null
}
```

---

### GET /assets/:assetId/url?lod=0
Returns a presigned R2 URL for the requested LOD variant. Used by the Three.js renderer at scene load time.

**Auth:** None required (called by renderer with anonymous session, URL is time-limited).  
**Cache:** Valkey key `brand:{brandId}:asset:{assetId}:lod{n}:url`, TTL 55 minutes.

**Response (200):**
```json
{ "url": "https://r2.cloudflarestorage.com/...", "expiresIn": 3600 }
```

**Error responses:**
- `404` — asset not found or LOD not ready
- `400` — invalid `lod` param (must be 0, 1, or 2)

---

### DELETE /assets/:assetId
Remove an asset and all its LOD variants.

**Auth:** JWT required. Asset must belong to requesting brand.

**What happens:**
1. Delete all R2 objects: original + lod0/1/2 + thumbnail
2. Remove DB row
3. Invalidate any Valkey URL cache entries

**Response:** 204 No Content

---

### GET /health
200 `{ "status": "ok" }`. No auth.

---

## LOD worker pool

- Pool of 5 goroutines (configurable via `LOD_WORKER_COUNT` env var)
- Each worker: calls `gltf-transform simplify` as a subprocess with target poly counts
- LOD targets: lod0 = 5K polys, lod1 = 20K polys, lod2 = original (copy only)
- After each LOD is generated: upload to R2, update `assets` table columns `r2_key_lod0/1/2`
- After all three: set `assets.status = 'ready'`
- On subprocess failure: set `assets.status = 'error'`, write error to `assets.error_msg`

---

## R2 key structure

```
brands/{brandId}/originals/{assetId}.glb
brands/{brandId}/lod/{assetId}-lod0.glb
brands/{brandId}/lod/{assetId}-lod1.glb
brands/{brandId}/lod/{assetId}-lod2.glb
brands/{brandId}/thumbnails/{assetId}-thumb.webp
```

Never write an R2 key without the `brands/{brandId}/` prefix.

---

## Environment variables required

```
DATABASE_URL        PostgreSQL connection string
VALKEY_URL          Valkey connection string
R2_ACCOUNT_ID       Cloudflare account ID
R2_ACCESS_KEY_ID    R2 access key
R2_SECRET_KEY       R2 secret key
R2_BUCKET           R2 bucket name
R2_PUBLIC_URL       Public CDN URL for R2 bucket
JWT_SECRET          For validating brand admin JWTs
LOD_WORKER_COUNT    Number of concurrent LOD workers (default: 5)
PORT                8002
```

---

## What you never do in this service

- Never serve GLB bytes directly from Go — always R2 presigned URLs
- Never generate LODs synchronously in the upload handler
- Never skip validation — malformed GLBs crash the renderer
- Never write R2 keys without the brand prefix
- Never allow a brand to access another brand's assets
