# T005 — Asset Upload Endpoint

**Depends on:** T001, T002, T004  
**Agent skills:** `.claude/agents/asset-pipeline.md` + `.claude/agents/go-services.md`  
**Service spec:** `__specs__/services/asset-service.md`

---

## What to build

The `POST /assets/upload` endpoint and the `GET /assets/:assetId/status` polling endpoint. Does not include the LOD worker — that is T006. This task ends with a file stored in R2 and a DB row with `status = 'processing'`.

---

## POST /assets/upload

1. Require JWT auth — extract `brand_id` from token
2. Check rate limit: Valkey key `brand:{brandId}:rate:upload`, max 10 per hour. Return 429 if exceeded.
3. Parse multipart form: field `file` (required), field `productId` (optional UUID)
4. Enforce 100MB limit — reject before reading full body if Content-Length > 100MB
5. Read file bytes
6. Validate GLB:
   - Check magic bytes: first 4 bytes must be `0x67 0x6C 0x54 0x46` (little-endian `glTF`)
   - Check size ≤ 100MB
   - Parse GLTF JSON chunk, check `asset.version == "2.0"`
   - Reject if any blocked extension found: `KHR_xmp_json_ld`
7. Generate `assetId` (UUID)
8. Upload original to R2: key `brands/{brandId}/originals/{assetId}.glb`
9. Write DB row to `assets` table: `brand_id`, `product_id` (if provided), `filename`, `r2_key`, `status = 'processing'`, `size_bytes`
10. Enqueue LOD job (send to worker pool channel — non-blocking)
11. Return 202: `{ assetId, status: "processing", pollUrl: "/assets/{assetId}/status" }`

---

## GET /assets/:assetId/status

1. Require JWT auth — `brand_id` from token
2. Query `assets` table: `SELECT id, status, r2_key_lod0, r2_key_lod1, r2_key_lod2, error_msg FROM assets WHERE id = @asset_id AND brand_id = @brand_id`
3. If not found: 404
4. Return:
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
Derive `lod.lodN` status from whether `r2_key_lodN` column is populated.

---

## GET /assets/:assetId/url?lod=0

1. No auth required (renderer calls this with anonymous session)
2. Parse `lod` param — must be 0, 1, or 2. Return 400 if invalid.
3. Look up asset in DB: get the R2 key for requested LOD. Return 404 if asset not found or LOD key not populated (not ready).
4. Check Valkey: `brand:{brandId}:asset:{assetId}:lod{n}:url`
   - Cache hit: return cached URL
   - Cache miss: generate presigned R2 URL (1hr expiry), cache in Valkey for 55 minutes, return URL
5. Return `{ url, expiresIn: 3600 }`

---

## R2 client setup

Create `/internal/store/r2_client.go` wrapping `aws-sdk-go-v2/service/s3`.  
Config: R2 endpoint URL is `https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com`  
Use path-style addressing (not virtual-hosted — R2 requires this).

---

## Acceptance criteria

- Upload a valid GLB → 202 response with assetId
- Upload a non-GLB file → 400 with clear error message
- Upload a file > 100MB → 413
- After upload: `GET /assets/{id}/status` returns `status: "processing"`
- After T006 LOD worker runs: same endpoint returns `status: "ready"`
- `GET /assets/{id}/url?lod=0` returns a presigned URL that loads in the browser
- A brand cannot see another brand's asset status or URL
