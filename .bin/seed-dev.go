// Command seed-dev inserts the fixture brand/space/product that the
// frontend falls back to out of the box (web/src/spaceId.js's
// FIXTURE_SPACE_ID, brand 11111111-1111-1111-1111-111111111111). Without
// this, a freshly migrated database has no space to load and the app shows
// "Unable to load this space."
//
// Idempotent: safe to run against an already-seeded database.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"os"

	_ "github.com/jackc/pgx/v5/stdlib"
)

const (
	brandID   = "11111111-1111-1111-1111-111111111111"
	spaceID   = "22222222-2222-2222-2222-222222222222"
	productID = "33333333-3333-3333-3333-333333333333"
)

func main() {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatal("DATABASE_URL is not set")
	}

	db, err := sql.Open("pgx", dbURL)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer db.Close()

	ctx := context.Background()
	if err := db.PingContext(ctx); err != nil {
		log.Fatalf("ping database: %v", err)
	}

	stmts := []struct {
		name string
		sql  string
		args []any
	}{
		{
			"brand",
			`INSERT INTO brands (id, slug, name, plan, status)
			 VALUES ($1, 'maison-lumiere', 'Maison Lumière', 'starter', 'active')
			 ON CONFLICT (id) DO NOTHING`,
			[]any{brandID},
		},
		{
			"space",
			`INSERT INTO spaces (id, brand_id, slug, name, status, mood, config, published_at)
			 VALUES ($1, $2, 'spring-collection', 'Maison Lumière — Spring Collection', 'published', 'evening-boutique', $3, NOW())
			 ON CONFLICT (id) DO NOTHING`,
			[]any{spaceID, brandID, spaceConfigJSON},
		},
		{
			"product",
			`INSERT INTO products (id, brand_id, space_id, slug, name, status, config)
			 VALUES ($1, $2, $3, 'le-sac-noir', 'Le Sac Noir', 'active', $4)
			 ON CONFLICT (id) DO NOTHING`,
			[]any{productID, brandID, spaceID, productConfigJSON},
		},
	}

	for _, s := range stmts {
		res, err := db.ExecContext(ctx, s.sql, s.args...)
		if err != nil {
			log.Fatalf("seed %s: %v", s.name, err)
		}
		n, _ := res.RowsAffected()
		if n > 0 {
			fmt.Printf("seeded %s\n", s.name)
		} else {
			fmt.Printf("%s already seeded, skipped\n", s.name)
		}
	}
}

const spaceConfigJSON = `{
  "version": "1",
  "locale": "en",
  "currency": "EUR",
  "environment": {
    "mood": "evening-boutique",
    "bounds": { "x": [-5, 5], "y": [-2, 2], "z": [-5, 5] },
    "lights": []
  },
  "navigation": { "smoothingFactor": 0.12, "smoothingFrames": 8, "fovDefault": 60 },
  "analytics": { "enabled": true, "consentRequired": true }
}`

// assetId is intentionally a placeholder with no backing R2 object — there
// is no real GLB in a freshly seeded MinIO bucket. The scene loads with
// correct mood lighting and the product card flow works against this
// fixture; ProductLoader just logs a warning and skips the mesh for this
// product until a real asset is uploaded (POST /assets/upload) and its
// assetId is updated here or via the database directly.
const productConfigJSON = `{
  "assetId": "44444444-4444-4444-4444-444444444444",
  "placement": { "position": [0, 0, 0], "rotation": [0, 0.785, 0], "scale": 1.0 },
  "card": {
    "initial": { "name": "Le Sac Noir", "material": "Full-grain calfskin" },
    "detail": {
      "price": 1250,
      "dimensions": "30 x 22 x 10 cm",
      "description": "A structured tote in full-grain calfskin, hand-finished in our Florence atelier.",
      "colors": ["Noir", "Cognac", "Ivoire"]
    },
    "deep": {
      "craftNote": "Every panel is cut from a single hide and edge-painted by hand — a technique we have used unchanged since 1962.",
      "ctaUrl": "https://example.com/products/le-sac-noir",
      "ctaLabel": "Reserve"
    }
  }
}`
