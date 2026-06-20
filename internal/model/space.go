// Package model holds shared data structures used across Atelier services.
package model

import "encoding/json"

// Space is the row shape read from the spaces table.
type Space struct {
	ID      string
	BrandID string
	Slug    string
	Name    string
	Config  json.RawMessage
}

// Product is the row shape read from the products table for a published
// space (only status = 'active' products are ever returned).
type Product struct {
	ID     string
	Slug   string
	Name   string
	Config json.RawMessage
}

// SpaceConfigResponse is the fully-resolved response shape returned by
// GET /spaces/:spaceId. It merges the space row's stored config JSONB with
// its active products, per docs/03-experience/SPACE-SCHEMA.md.
type SpaceConfigResponse struct {
	Version     string          `json:"version"`
	Meta        SpaceMeta       `json:"meta"`
	Environment json.RawMessage `json:"environment"`
	Products    []ProductConfig `json:"products"`
	Navigation  json.RawMessage `json:"navigation"`
	Analytics   json.RawMessage `json:"analytics"`
}

// SpaceMeta is the meta block of the space config response.
type SpaceMeta struct {
	BrandID  string `json:"brandId"`
	SpaceID  string `json:"spaceId"`
	Slug     string `json:"slug"`
	Name     string `json:"name"`
	Locale   string `json:"locale"`
	Currency string `json:"currency"`
}

// ProductConfig is a single resolved entry in the response's products array:
// stable identity fields (id, slug, name) merged with the product's stored
// placement/interaction/card config.
type ProductConfig struct {
	ID          string          `json:"id"`
	Slug        string          `json:"slug"`
	Name        string          `json:"name"`
	AssetID     string          `json:"assetId,omitempty"`
	Placement   json.RawMessage `json:"placement,omitempty"`
	Interaction json.RawMessage `json:"interaction,omitempty"`
	Card        json.RawMessage `json:"card,omitempty"`
}

// SessionTokenResponse is returned by POST /spaces/:spaceId/session.
type SessionTokenResponse struct {
	SessionToken string `json:"sessionToken"`
	ExpiresIn    int    `json:"expiresIn"`
}
