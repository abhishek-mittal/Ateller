package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"

	"github.com/rs/zerolog"

	"github.com/provnak/atelier/internal/store"
)

// defaultLODWorkerCount is the fallback worker pool size when
// LOD_WORKER_COUNT is unset, per asset-service.md.
const defaultLODWorkerCount = 5

// lodTempRoot is the base directory under which each job gets its own
// {assetId} subdirectory for the original download and the three generated
// LOD files. Cleaned up unconditionally (success or failure) after each job.
const lodTempRoot = "/tmp/atelier-lod"

// lod0TargetPolyCount and lod1TargetPolyCount are the polygon budgets used
// to compute the --ratio argument passed to gltf-transform simplify, per
// asset-service.md's LOD targets table.
const (
	lod0TargetPolyCount = 5000
	lod1TargetPolyCount = 20000
)

// gltfTransformError is the fixed --error argument for gltf-transform
// simplify, per asset-pipeline.md.
const gltfTransformError = "0.001"

// gltfTransformPackage is the npm package that provides the gltf-transform
// CLI binary. The asset-service.md / asset-pipeline.md docs write the
// invocation as "npx gltf-transform ...", but there is no npm package
// literally named "gltf-transform" — the CLI is published as
// "@gltf-transform/cli" (which is what exposes the "gltf-transform" bin
// name once installed). Invoking npx with the package name directly is what
// actually resolves in a clean environment, so that is what this worker
// runs; the on-disk binary name surfaced to operators is still
// "gltf-transform".
const gltfTransformPackage = "@gltf-transform/cli"

// LODWorkerPool drains a *LODQueue with a fixed number of goroutines, each
// running the full per-job LOD pipeline described in asset-service.md:
// download original -> simplify to lod0/lod1 -> copy to lod2 -> upload all
// three -> mark the asset ready, or mark it errored on any failure.
type LODWorkerPool struct {
	queue      *LODQueue
	assetStore *store.AssetStore
	r2         *store.R2Client
	log        zerolog.Logger
	wg         sync.WaitGroup
}

// NewLODWorkerPool constructs a LODWorkerPool. Start must be called to
// actually spin up the worker goroutines.
func NewLODWorkerPool(queue *LODQueue, assetStore *store.AssetStore, r2 *store.R2Client, log zerolog.Logger) *LODWorkerPool {
	return &LODWorkerPool{
		queue:      queue,
		assetStore: assetStore,
		r2:         r2,
		log:        log,
	}
}

// Start launches workerCount goroutines, each looping over the shared job
// channel until it is closed. If workerCount is not positive,
// defaultLODWorkerCount is used instead. Start returns immediately — it
// never blocks the caller (main.go's startup path or the HTTP layer).
func (p *LODWorkerPool) Start(workerCount int) {
	if workerCount <= 0 {
		workerCount = defaultLODWorkerCount
	}

	for i := 0; i < workerCount; i++ {
		workerID := i
		p.wg.Add(1)
		go func() {
			defer p.wg.Done()
			p.runWorker(workerID)
		}()
	}

	p.log.Info().Int("worker_count", workerCount).Msg("LOD worker pool started")
}

// Wait blocks until every worker goroutine has exited (i.e. the job channel
// has been closed and drained). Primarily useful for graceful shutdown and
// tests; the HTTP server does not need to call this.
func (p *LODWorkerPool) Wait() {
	p.wg.Wait()
}

// runWorker is the per-goroutine loop: receive a job, process it fully
// (including all error handling and cleanup), then loop again.
func (p *LODWorkerPool) runWorker(workerID int) {
	for job := range p.queue.Jobs {
		p.processJob(workerID, job)
	}
}

// processJob runs the full LOD pipeline for a single job and never panics
// or returns an error to the caller — every failure path is handled
// internally by marking the asset row as errored and logging.
func (p *LODWorkerPool) processJob(workerID int, job LODJob) {
	ctx := context.Background()

	log := p.log.With().
		Int("worker_id", workerID).
		Str("asset_id", job.AssetID).
		Str("brand_id", job.BrandID).
		Logger()

	jobDir := filepath.Join(lodTempRoot, job.AssetID)
	defer cleanupJobDir(log, jobDir)

	if err := p.runPipeline(ctx, log, job, jobDir); err != nil {
		// asset_id and brand_id are already bound on log via the .With()
		// context constructed above, per the project's zerolog convention.
		log.Error().Err(err).Msg("LOD generation failed")
		p.markError(ctx, log, job, err)
		return
	}

	log.Info().Msg("LOD generation succeeded")
}

// runPipeline performs every step of LOD generation that can fail:
// download, simplify x2, copy, upload x3, and the final DB update. It
// returns the first error encountered; all cleanup (temp files) happens in
// the caller via defer regardless of where this returns.
func (p *LODWorkerPool) runPipeline(ctx context.Context, log zerolog.Logger, job LODJob, jobDir string) error {
	if err := os.MkdirAll(jobDir, 0o755); err != nil {
		return fmt.Errorf("create job temp dir: %w", err)
	}

	originalPath := filepath.Join(jobDir, "original.glb")

	original, err := p.r2.GetObject(ctx, job.R2Key)
	if err != nil {
		return fmt.Errorf("download original from r2: %w", err)
	}

	if err := os.WriteFile(originalPath, original, 0o644); err != nil {
		return fmt.Errorf("write original to temp file: %w", err)
	}

	polyCount, err := countTriangles(original)
	if err != nil {
		return fmt.Errorf("read polygon count from original glb: %w", err)
	}
	if polyCount <= 0 {
		return fmt.Errorf("original glb has no triangles to simplify (poly count %d)", polyCount)
	}

	lod0Path := filepath.Join(jobDir, "lod0.glb")
	lod1Path := filepath.Join(jobDir, "lod1.glb")
	lod2Path := filepath.Join(jobDir, "lod2.glb")

	lod0Ratio := simplifyRatio(lod0TargetPolyCount, polyCount)
	if err := runGLTFSimplify(ctx, originalPath, lod0Path, lod0Ratio); err != nil {
		return fmt.Errorf("generate lod0: %w", err)
	}

	lod1Ratio := simplifyRatio(lod1TargetPolyCount, polyCount)
	if err := runGLTFSimplify(ctx, originalPath, lod1Path, lod1Ratio); err != nil {
		return fmt.Errorf("generate lod1: %w", err)
	}

	// lod2 is a plain copy of the original — full quality, no
	// simplification, per asset-service.md.
	if err := copyFile(originalPath, lod2Path); err != nil {
		return fmt.Errorf("copy original for lod2: %w", err)
	}

	r2KeyLOD0 := lodR2Key(job.BrandID, job.AssetID, 0)
	r2KeyLOD1 := lodR2Key(job.BrandID, job.AssetID, 1)
	r2KeyLOD2 := lodR2Key(job.BrandID, job.AssetID, 2)

	if err := p.uploadLODFile(ctx, lod0Path, r2KeyLOD0); err != nil {
		return fmt.Errorf("upload lod0: %w", err)
	}
	if err := p.uploadLODFile(ctx, lod1Path, r2KeyLOD1); err != nil {
		return fmt.Errorf("upload lod1: %w", err)
	}
	if err := p.uploadLODFile(ctx, lod2Path, r2KeyLOD2); err != nil {
		return fmt.Errorf("upload lod2: %w", err)
	}

	if err := p.assetStore.MarkAssetReady(ctx, store.MarkAssetReadyParams{
		AssetID:   job.AssetID,
		BrandID:   job.BrandID,
		R2KeyLOD0: r2KeyLOD0,
		R2KeyLOD1: r2KeyLOD1,
		R2KeyLOD2: r2KeyLOD2,
	}); err != nil {
		return fmt.Errorf("mark asset ready: %w", err)
	}

	log.Debug().
		Str("r2_key_lod0", r2KeyLOD0).
		Str("r2_key_lod1", r2KeyLOD1).
		Str("r2_key_lod2", r2KeyLOD2).
		Int("poly_count", polyCount).
		Msg("uploaded all three LOD variants")

	return nil
}

// uploadLODFile reads a generated LOD file from disk and uploads it to R2.
func (p *LODWorkerPool) uploadLODFile(ctx context.Context, path, r2Key string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("read generated lod file %q: %w", path, err)
	}
	if err := p.r2.PutObject(ctx, r2Key, data, "model/gltf-binary"); err != nil {
		return fmt.Errorf("upload to r2 key %q: %w", r2Key, err)
	}
	return nil
}

// markError records a job failure on the asset row. If the DB update
// itself fails, that is logged too (at this point there is nothing further
// to retry within this job).
func (p *LODWorkerPool) markError(ctx context.Context, log zerolog.Logger, job LODJob, cause error) {
	if err := p.assetStore.MarkAssetError(ctx, job.BrandID, job.AssetID, cause.Error()); err != nil {
		log.Error().Err(err).Msg("failed to write error status to asset row after LOD failure")
	}
}

// cleanupJobDir removes a job's temp directory and everything in it. Called
// via defer for every job regardless of success or failure, per
// asset-service.md's "clean up temp files" step.
func cleanupJobDir(log zerolog.Logger, jobDir string) {
	if err := os.RemoveAll(jobDir); err != nil {
		log.Error().Err(err).Str("job_dir", jobDir).Msg("failed to clean up LOD temp directory")
	}
}

// runGLTFSimplify invokes gltf-transform simplify as a subprocess.
func runGLTFSimplify(ctx context.Context, inputPath, outputPath string, ratio float64) error {
	cmd := exec.CommandContext(ctx,
		"npx", "--yes", gltfTransformPackage, "simplify",
		inputPath, outputPath,
		"--ratio", strconv.FormatFloat(ratio, 'f', 3, 64),
		"--error", gltfTransformError,
	)

	var stderr bytes.Buffer
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		return fmt.Errorf("gltf-transform simplify failed: %w — stderr: %s", err, stderr.String())
	}
	return nil
}

// simplifyRatio computes the --ratio argument for gltf-transform simplify:
// the fraction of the original triangle count that should remain after
// simplification, clamped to (0, 1]. A target poly count at or above the
// actual count yields a ratio of 1.0 (no reduction needed).
func simplifyRatio(targetPolyCount, actualPolyCount int) float64 {
	if actualPolyCount <= 0 {
		return 1.0
	}
	ratio := float64(targetPolyCount) / float64(actualPolyCount)
	if ratio > 1.0 {
		return 1.0
	}
	if ratio <= 0 {
		// gltf-transform rejects a ratio of exactly 0; use a tiny positive
		// floor instead so an extreme target still produces a (near-empty)
		// valid mesh rather than failing outright.
		return 0.001
	}
	return ratio
}

// copyFile copies src to dst byte-for-byte. Used for the lod2 (full
// quality, no simplification) variant.
func copyFile(src, dst string) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return fmt.Errorf("read %q: %w", src, err)
	}
	if err := os.WriteFile(dst, data, 0o644); err != nil {
		return fmt.Errorf("write %q: %w", dst, err)
	}
	return nil
}

// lodR2Key builds the R2 key for a generated LOD file, per the mandatory
// brands/{brandId}/ prefix.
func lodR2Key(brandID, assetID string, lod int) string {
	return fmt.Sprintf("brands/%s/lod/%s-lod%d.glb", brandID, assetID, lod)
}

// --- GLB triangle counting -------------------------------------------------
//
// gltf-transform's --ratio flag needs the fraction of triangles to keep, so
// the worker needs the *actual* triangle count of the uploaded mesh before
// it can compute lod0/lod1 ratios from the 5,000 / 20,000 polygon targets in
// asset-service.md. This reuses extractJSONChunk from glb_validation.go
// (same package) to get at the embedded glTF JSON chunk — that helper
// already does the GLB container parsing (magic/length/chunk-type checks)
// as part of upload validation, so there is no need to duplicate it here —
// and then walks the GLTF JSON's mesh primitives to sum up triangle counts
// from accessor counts.

// gltfAccessor mirrors the subset of a glTF accessor entry needed to
// compute triangle counts (only the element count matters here).
type gltfAccessor struct {
	Count int `json:"count"`
}

// gltfDocument mirrors the subset of the top-level glTF JSON document
// needed to compute a total triangle count across all mesh primitives.
type gltfDocument struct {
	Meshes []struct {
		Primitives []struct {
			Mode       *int `json:"mode"`
			Indices    *int `json:"indices"`
			Attributes struct {
				Position *int `json:"POSITION"`
			} `json:"attributes"`
		} `json:"primitives"`
	} `json:"meshes"`
	Accessors []gltfAccessor `json:"accessors"`
}

// glPrimitiveModeTriangles is the GLTF primitive "mode" value for triangle
// lists (the default when "mode" is omitted), per the GLTF 2.0 spec.
const glPrimitiveModeTriangles = 4

// countTriangles parses a GLB's embedded glTF JSON chunk and sums the
// triangle count across every mesh primitive that uses triangle-list mode.
// For an indexed primitive, triangle count is indices-accessor-count / 3;
// for a non-indexed primitive, it's POSITION-accessor-count / 3. Primitives
// using any other topology (lines, points, strips, fans) are skipped, since
// gltf-transform's simplify targets triangulated meshes.
func countTriangles(glb []byte) (int, error) {
	jsonChunk, err := extractJSONChunk(glb)
	if err != nil {
		return 0, err
	}

	var doc gltfDocument
	if err := json.Unmarshal(jsonChunk, &doc); err != nil {
		return 0, fmt.Errorf("unmarshal glb json chunk: %w", err)
	}

	total := 0
	for _, mesh := range doc.Meshes {
		for _, prim := range mesh.Primitives {
			if prim.Mode != nil && *prim.Mode != glPrimitiveModeTriangles {
				continue
			}

			var vertexOrIndexCount int
			switch {
			case prim.Indices != nil:
				vertexOrIndexCount, err = accessorCount(doc.Accessors, *prim.Indices)
			case prim.Attributes.Position != nil:
				vertexOrIndexCount, err = accessorCount(doc.Accessors, *prim.Attributes.Position)
			default:
				continue
			}
			if err != nil {
				return 0, err
			}

			total += vertexOrIndexCount / 3
		}
	}

	return total, nil
}

// accessorCount returns the "count" field of the accessor at the given
// index, bounds-checked against the document's accessors array.
func accessorCount(accessors []gltfAccessor, idx int) (int, error) {
	if idx < 0 || idx >= len(accessors) {
		return 0, fmt.Errorf("accessor index %d out of range (have %d accessors)", idx, len(accessors))
	}
	return accessors[idx].Count, nil
}
