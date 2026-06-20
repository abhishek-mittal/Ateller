// Package model holds shared structs used across handler, service, and
// store layers.
package model

import "time"

// BrandUser is a brand admin account row from brand_users. PasswordHash is
// never serialized to JSON and must never be included in any API response.
type BrandUser struct {
	ID           string     `json:"id"`
	BrandID      string     `json:"brandId"`
	Email        string     `json:"email"`
	PasswordHash string     `json:"-"`
	Role         string     `json:"role"`
	LastLogin    *time.Time `json:"lastLogin,omitempty"`
	CreatedAt    time.Time  `json:"createdAt"`
}
