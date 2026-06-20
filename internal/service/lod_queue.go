package service

import "github.com/rs/zerolog"

// lodQueueCapacity is the buffer size of the LOD job queue. It matches the
// worker pool size the LOD worker pool (T006) will run, so that a burst of
// uploads up to this size never blocks the upload handler even before any
// consumer exists.
const lodQueueCapacity = 50

// LODJob describes a single asset whose three LOD variants still need to be
// generated. It carries everything a future worker needs to fetch the
// original from R2, run gltf-transform, upload the results, and update the
// assets row — without another database round trip just to resolve brand
// scoping.
type LODJob struct {
	AssetID string
	BrandID string
	R2Key   string
}

// LODQueue is a fire-and-forget, buffered channel of pending LOD jobs.
//
// IMPORTANT — scope boundary: this task (T005) only creates and writes to
// this queue. There is no consumer goroutine here; draining it and actually
// generating LOD0/1/2 is T006's job (the worker pool described in
// asset-service.md "LOD worker pool" and asset-pipeline.md). The channel is
// sized generously (lodQueueCapacity, matching T006's planned default
// worker count of 5 with headroom for bursts) specifically so that
// Enqueue never blocks the HTTP handler in this task's scope. Once T006
// adds its `for job := range queue.Jobs` worker loop, jobs already sitting
// in the buffer will be drained automatically — no replay logic is needed
// here.
type LODQueue struct {
	Jobs chan LODJob
	log  zerolog.Logger
}

// NewLODQueue constructs a buffered LOD job queue.
func NewLODQueue(log zerolog.Logger) *LODQueue {
	return &LODQueue{
		Jobs: make(chan LODJob, lodQueueCapacity),
		log:  log,
	}
}

// Enqueue submits a job without blocking. If the buffer is ever full (only
// possible once uploads dramatically outpace T006's future worker pool),
// the job is dropped and logged at error level rather than blocking the
// upload response — the asset row already exists with status='processing'
// so it is not lost permanently, only delayed until an operator or a future
// retry mechanism re-enqueues it.
func (q *LODQueue) Enqueue(job LODJob) {
	select {
	case q.Jobs <- job:
		q.log.Debug().Str("asset_id", job.AssetID).Str("brand_id", job.BrandID).Msg("enqueued LOD job")
	default:
		q.log.Error().Str("asset_id", job.AssetID).Str("brand_id", job.BrandID).Msg("LOD queue full — job dropped, asset remains in processing status")
	}
}
