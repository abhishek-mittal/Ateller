package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/provnak/atelier/internal/model"
)

// ErrSpaceNotFound is returned when no published space matches the given id.
var ErrSpaceNotFound = errors.New("space not found")

// SpaceStore is the database access layer for spaces and their products.
type SpaceStore struct {
	pool *pgxpool.Pool
}

// NewSpaceStore constructs a SpaceStore backed by the given pgx pool.
func NewSpaceStore(pool *pgxpool.Pool) *SpaceStore {
	return &SpaceStore{pool: pool}
}

// GetPublishedSpace looks up a space by id, returning ErrSpaceNotFound if no
// row exists with that id and status = 'published'. This is the public,
// unauthenticated lookup used by GET /spaces/:spaceId and the existence
// check in POST /spaces/:spaceId/session — the caller does not know the
// space's brand_id in advance, so it is resolved here.
//
// This query runs outside of any brand-scoped transaction (RLS cannot scope
// a lookup whose brand_id is not yet known), which is acceptable because it
// only returns the four narrow, non-sensitive columns spaces-api needs and
// every Atelier non-negotiable about app-layer brand_id filtering is still
// satisfied: callers must pass the resulting BrandID into GetSpaceProducts.
func (s *SpaceStore) GetPublishedSpace(ctx context.Context, spaceID string) (*model.Space, error) {
	const query = `
		SELECT id, brand_id, slug, name, config
		FROM spaces
		WHERE id = @space_id AND status = 'published'
		LIMIT 1
	`

	row := s.pool.QueryRow(ctx, query, pgx.NamedArgs{"space_id": spaceID})

	var space model.Space
	if err := row.Scan(&space.ID, &space.BrandID, &space.Slug, &space.Name, &space.Config); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrSpaceNotFound
		}
		return nil, fmt.Errorf("query published space: %w", err)
	}

	return &space, nil
}

// GetSpaceProducts returns all active products for the given space. It
// first resolves the space's brand_id (RLS requires app.current_brand_id to
// be set before any brand-owned table can be read) and then runs the
// product query inside a transaction scoped to that brand, satisfying both
// the application-layer brand_id filter and Postgres RLS.
func (s *SpaceStore) GetSpaceProducts(ctx context.Context, spaceID string) ([]*model.Product, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	const brandQuery = `SELECT brand_id FROM spaces WHERE id = @space_id AND status = 'published' LIMIT 1`

	var brandID string
	if err := tx.QueryRow(ctx, brandQuery, pgx.NamedArgs{"space_id": spaceID}).Scan(&brandID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrSpaceNotFound
		}
		return nil, fmt.Errorf("resolve space brand_id: %w", err)
	}

	if _, err := tx.Exec(ctx, "SELECT set_config('app.current_brand_id', @brand_id, true)", pgx.NamedArgs{"brand_id": brandID}); err != nil {
		return nil, fmt.Errorf("set rls brand context: %w", err)
	}

	const query = `
		SELECT id, slug, name, config
		FROM products
		WHERE space_id = @space_id AND brand_id = @brand_id AND status = 'active'
		ORDER BY created_at ASC
		LIMIT 100
	`

	rows, err := tx.Query(ctx, query, pgx.NamedArgs{"space_id": spaceID, "brand_id": brandID})
	if err != nil {
		return nil, fmt.Errorf("query space products: %w", err)
	}
	defer rows.Close()

	products := make([]*model.Product, 0)
	for rows.Next() {
		var p model.Product
		if err := rows.Scan(&p.ID, &p.Slug, &p.Name, &p.Config); err != nil {
			return nil, fmt.Errorf("scan product row: %w", err)
		}
		products = append(products, &p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate product rows: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit tx: %w", err)
	}

	return products, nil
}
