package model

import "time"

// Asset is the row shape read from the assets table.
type Asset struct {
	ID        string
	BrandID   string
	ProductID *string
	Filename  string
	R2Key     string
	R2KeyLOD0 *string
	R2KeyLOD1 *string
	R2KeyLOD2 *string
	Status    string
	SizeBytes *int64
	ErrorMsg  *string
	CreatedAt time.Time
}

// UploadResponse is returned by POST /assets/upload on success (202).
type UploadResponse struct {
	AssetID string `json:"assetId"`
	Status  string `json:"status"`
	PollURL string `json:"pollUrl"`
}

// LODStatus is the per-LOD-level readiness block in the status response.
type LODStatus struct {
	LOD0 string `json:"lod0"`
	LOD1 string `json:"lod1"`
	LOD2 string `json:"lod2"`
}

// StatusResponse is returned by GET /assets/:assetId/status.
type StatusResponse struct {
	AssetID      string    `json:"assetId"`
	Status       string    `json:"status"`
	LOD          LODStatus `json:"lod"`
	ErrorMessage *string   `json:"errorMessage"`
}

// PresignedURLResponse is returned by GET /assets/:assetId/url.
type PresignedURLResponse struct {
	URL       string `json:"url"`
	ExpiresIn int    `json:"expiresIn"`
}
