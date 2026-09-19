---
name: asset-pipeline
description: Use when working on GLB upload handling, LOD generation via gltf-transform, R2 storage keys, presigned URL generation, or Cloudflare cache headers.
---

# Atelier — Agent Skill: Asset Pipeline

> Load this skill when working on GLB upload, LOD generation, R2 storage, or asset delivery.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot

---

## What You Are Building

The asset pipeline is how luxury brands get their 3D products into an Atelier space. A brand uploads a GLB file. The pipeline validates it, generates three LOD variants, stores all four in Cloudflare R2, and makes them available via presigned URLs that Cloudflare CDN caches at edge nodes globally.

---

## Pipeline Stages

```
Brand uploads GLB (POST /assets/upload)
        ↓
1. Validation       — file integrity, GLTF 2.0 compliance, size limit, no embedded scripts
        ↓
2. Original store   — R2: brands/{brandId}/originals/{assetId}.glb
        ↓
3. LOD generation   — goroutine worker pool, uses gltf-transform CLI via subprocess
        ↓
4. LOD store        — R2: brands/{brandId}/lod/{assetId}-lod{0,1,2}.glb
        ↓
5. Status update    — PostgreSQL assets table: status = 'ready', r2_key_lod0/1/2 populated
        ↓
6. URL generation   — presigned R2 URLs issued to renderer on demand
        ↓
Cloudflare edge caches all LOD variants
```

---

## LOD Targets

| Level | Polygon Budget | File Size Target | When Used |
|---|---|---|---|
| LOD0 | < 5,000 polys | < 500KB | Scene init, distant view (> 8 units) |
| LOD1 | < 20,000 polys | < 2MB | Mid-range (3–8 units from camera) |
| LOD2 | Full (original) | < 30MB | Close inspect, select state (< 3 units) |

---

## Validation Rules (enforce all, reject on failure)

```go
// File must be valid GLTF 2.0 binary (GLB)
// Magic bytes: 0x46546C67 (glTF)
func validateGLBMagic(data []byte) error {
    if len(data) < 12 { return ErrTooSmall }
    if binary.LittleEndian.Uint32(data[0:4]) != 0x46546C67 { return ErrNotGLTF }
    return nil
}

// Size limit: 100MB
const MaxAssetSizeBytes = 100 * 1024 * 1024

// No embedded scripts or extensions that execute code
// Blocked extensions: KHR_xmp_json_ld (can embed arbitrary JSON)
// Allowed extensions: KHR_materials_unlit, KHR_draco_mesh_compression,
//                     KHR_texture_basisu, KHR_mesh_quantization
```

---

## R2 Key Structure

```
brands/{brandId}/originals/{assetId}.glb          — original upload
brands/{brandId}/lod/{assetId}-lod0.glb           — LOD0 (low poly)
brands/{brandId}/lod/{assetId}-lod1.glb           — LOD1 (mid poly)
brands/{brandId}/lod/{assetId}-lod2.glb           — LOD2 (full quality)
brands/{brandId}/thumbnails/{assetId}-thumb.webp  — 512x512 preview image
```

Never construct an R2 key without the `brands/{brandId}/` prefix. This is the multi-tenancy boundary.

---

## Presigned URL Generation

Renderer requests asset URLs via `GET /assets/{assetId}/url?lod=0`. The asset-service issues a presigned R2 URL valid for 1 hour. The URL is cached in Valkey under `brand:{brandId}:asset:{assetId}:lod{n}:url` with 55-minute TTL (slightly shorter than URL validity to prevent stale URLs).

```go
func (s *AssetService) GetPresignedURL(ctx context.Context, brandID, assetID string, lod int) (string, error) {
    cacheKey := fmt.Sprintf("brand:%s:asset:%s:lod%d:url", brandID, assetID, lod)

    // Check cache first
    cached, err := s.valkey.Get(ctx, cacheKey).Result()
    if err == nil {
        return cached, nil
    }

    // Generate presigned URL
    r2Key := fmt.Sprintf("brands/%s/lod/%s-lod%d.glb", brandID, assetID, lod)
    url, err := s.r2.PresignGetObject(ctx, r2Key, 1*time.Hour)
    if err != nil {
        return "", err
    }

    // Cache for 55 minutes
    s.valkey.Set(ctx, cacheKey, url, 55*time.Minute)
    return url, nil
}
```

---

## LOD Generation (subprocess approach)

Use `gltf-transform` (Node.js CLI) invoked as a subprocess from Go. This avoids implementing mesh decimation in Go — the tool is battle-tested and produces high-quality results.

```go
func generateLOD(inputPath, outputPath string, targetPolyCount int) error {
    cmd := exec.Command(
        "npx", "gltf-transform", "simplify",
        inputPath, outputPath,
        "--ratio", strconv.FormatFloat(computeRatio(inputPath, targetPolyCount), 'f', 3, 64),
        "--error", "0.001",
    )

    var stderr bytes.Buffer
    cmd.Stderr = &stderr

    if err := cmd.Run(); err != nil {
        return fmt.Errorf("LOD generation failed: %w — stderr: %s", err, stderr.String())
    }
    return nil
}
```

Worker pool handles multiple concurrent LOD jobs without blocking the HTTP layer:

```go
const defaultWorkerCount = 5

type LODWorkerPool struct {
    jobs    chan LODJob
    wg      sync.WaitGroup
}

func (p *LODWorkerPool) Start(workerCount int) {
    for i := 0; i < workerCount; i++ {
        p.wg.Add(1)
        go func() {
            defer p.wg.Done()
            for job := range p.jobs {
                job.Process() // generates all 3 LOD levels, updates DB
            }
        }()
    }
}
```

---

## Cloudflare Cache Headers

When issuing presigned URLs, set Cache-Control headers so Cloudflare edge caches LOD files aggressively — they are immutable once generated:

```
Cache-Control: public, max-age=86400, immutable
```

LOD files never change after generation. If a brand re-uploads a product, a new assetId is created — old files remain cached until TTL expires.

---

## What You Never Do

- Never serve GLB files directly from the Go service — always via R2 presigned URL or Cloudflare CDN
- Never generate LODs synchronously in the upload handler — always use the worker pool
- Never skip validation — a malformed GLB will crash the Three.js renderer client-side
- Never use a shared R2 key prefix across brands — `brands/{brandId}/` prefix is mandatory
- Never expose the original R2 key to the client — always presigned URLs with expiry
- Never store brand A's assets under brand B's prefix
