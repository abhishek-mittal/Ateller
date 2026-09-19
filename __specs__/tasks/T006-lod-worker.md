# T006 — LOD Generation Worker Pool

**Depends on:** T005  
**Agent skills:** `.claude/agents/asset-pipeline.md`

---

## What to build

The background goroutine worker pool that takes uploaded GLB files, generates three LOD variants using gltf-transform, stores them in R2, and marks the asset ready.

---

## Worker pool

Create `/internal/service/lod_worker.go`:

- Pool of 5 goroutines (configurable via `LOD_WORKER_COUNT` env var, default 5)
- Jobs communicated via a buffered channel: `jobs chan LODJob` with buffer size 50
- Each worker runs a loop: receive job → process → loop

```go
type LODJob struct {
    AssetID  string
    BrandID  string
    R2Key    string   // original file R2 key
}
```

---

## Per-job processing

For each job:

1. Download original GLB from R2 to a temp file in `/tmp/atelier-lod/{assetId}/`
2. Run gltf-transform for each LOD level:
   - lod0: `npx gltf-transform simplify input.glb lod0.glb --ratio {ratio} --error 0.001`  
     ratio = target 5,000 polys ÷ actual poly count (read from GLTF JSON)
   - lod1: same with ratio for 20,000 polys
   - lod2: copy of original (no simplification needed)
3. Upload each to R2:
   - `brands/{brandId}/lod/{assetId}-lod0.glb`
   - `brands/{brandId}/lod/{assetId}-lod1.glb`
   - `brands/{brandId}/lod/{assetId}-lod2.glb`
4. After all three uploads: update `assets` table:
   - `r2_key_lod0`, `r2_key_lod1`, `r2_key_lod2` = the R2 keys
   - `status = 'ready'`
5. Clean up temp files in `/tmp/atelier-lod/{assetId}/`

**On any failure:** set `assets.status = 'error'`, write error message to `assets.error_msg`. Clean up temp files. Log with zerolog at error level including `asset_id` and `brand_id`.

---

## gltf-transform dependency

`gltf-transform` is a Node.js CLI tool. It must be available as `npx gltf-transform` in the runtime environment. The Dockerfile for asset-service must include Node.js.

For the Docker environment:
```dockerfile
RUN apt-get install -y nodejs npm
RUN npm install -g @gltf-transform/cli
```

---

## Integration with upload handler

The upload handler (T005) sends to the pool:
```go
workerPool.jobs <- LODJob{ AssetID: assetId, BrandID: brandID, R2Key: r2Key }
```

This must be non-blocking. If the channel is full (all 50 buffer slots taken), log a warning and return 503 to the brand with message "Processing queue full, try again in a moment."

---

## Acceptance criteria

- After upload, worker automatically picks up the job within 1 second
- All three LOD files appear in R2 under correct keys
- `GET /assets/{id}/status` changes from `processing` to `ready`
- A deliberately invalid GLB (valid upload but corrupt structure) causes `status: "error"` with a readable error message
- Temp files are cleaned up after processing (success or failure)
- Worker pool handles 5 concurrent jobs without blocking the HTTP layer
