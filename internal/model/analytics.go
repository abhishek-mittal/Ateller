package model

// DwellRow is a single row returned by GET /brand/analytics/dwell, sourced
// from the product_dwell_daily continuous aggregate (or raw session_events
// for the not-yet-aggregated portion of the range).
type DwellRow struct {
	ProductID     string  `json:"productId"`
	Bucket        string  `json:"bucket"`
	DwellCount    int64   `json:"dwellCount"`
	AvgDwellMs    float64 `json:"avgDwellMs"`
	MaxDwellMs    int64   `json:"maxDwellMs"`
	MedianDwellMs float64 `json:"medianDwellMs"`
}

// SessionCountRow is a single row returned by GET /brand/analytics/sessions,
// sourced from the session_counts_daily continuous aggregate.
type SessionCountRow struct {
	Bucket       string `json:"bucket"`
	SessionCount int64  `json:"sessionCount"`
}

// CardLayerRow is a single row returned by GET /brand/analytics/cards, a raw
// aggregation over session_events for event_type = 'card_layer'.
type CardLayerRow struct {
	ProductID string `json:"productId"`
	Layer     string `json:"layer"`
	Count     int64  `json:"count"`
}

// ZoomRow is a single row returned by GET /brand/analytics/zoom, a raw
// aggregation over session_events for event_type = 'zoom'.
type ZoomRow struct {
	ProductID string  `json:"productId"`
	AvgDepth  float64 `json:"avgDepth"`
	ZoomCount int64   `json:"zoomCount"`
}
