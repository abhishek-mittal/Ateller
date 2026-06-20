package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/provnak/atelier/internal/model"
)

// ErrAssetNotFound is returned when no assets row matches the given id
// (optionally scoped to a brand_id). Handlers must map this to a 404 and
// never reveal whether the row exists under a different brand.
var ErrAssetNotFound = errors.New("asset not found")

// AssetStore is the database access layer for the assets table.
type AssetStore struct {
	pool *pgxpool.Pool
}

// NewAssetStore builds an AssetStore backed by the given pgx pool.
func NewAssetStore(pool *pgxpool.Pool) *AssetStore {
	return &AssetStore{pool: pool}
}

// CreateAssetParams are the fields needed to insert a new assets row.
type CreateAssetParams struct {
	ID        string
	BrandID   string
	ProductID *string
	Filename  string
	R2Key     string
	SizeBytes int64
}

// CreateAsset inserts a new assets row with status='processing'. Sets the
// RLS brand context before writing, in addition to the explicit
// brand_id column value, satisfying both the application-layer and
// database-layer multi-tenancy guarantees.
func (s *AssetStore) CreateAsset(ctx context.Context, p CreateAssetParams) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := setBrandContext(ctx, tx, p.BrandID); err != nil {
		return err
	}

	const query = `
		INSERT INTO assets (id, brand_id, product_id, filename, r2_key, status, size_bytes)
		VALUES (@id, @brand_id, @product_id, @filename, @r2_key, 'processing', @size_bytes)
	`

	_, err = tx.Exec(ctx, query, pgx.NamedArgs{
		"id":         p.ID,
		"brand_id":   p.BrandID,
		"product_id": p.ProductID,
		"filename":   p.Filename,
		"r2_key":     p.R2Key,
		"size_bytes": p.SizeBytes,
	})
	if err != nil {
		return fmt.Errorf("insert asset row: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}

	return nil
}

// GetAssetByBrand looks up an asset by id, scoped to brandID at the
// application layer (WHERE clause) as well as the RLS layer (session
// variable). Returns ErrAssetNotFound if no row matches either the id or
// the brand scope — a brand can never distinguish "asset does not exist"
// from "asset belongs to another brand".
func (s *AssetStore) GetAssetByBrand(ctx context.Context, brandID, assetID string) (*model.Asset, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := setBrandContext(ctx, tx, brandID); err != nil {
		return nil, err
	}

	const query = `
		SELECT id, brand_id, product_id, filename, r2_key, r2_key_lod0, r2_key_lod1, r2_key_lod2,
		       status, size_bytes, error_msg, created_at
		FROM assets
		WHERE id = @asset_id AND brand_id = @brand_id
		LIMIT 1
	`

	row := tx.QueryRow(ctx, query, pgx.NamedArgs{"asset_id": assetID, "brand_id": brandID})

	asset, err := scanAsset(row)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrAssetNotFound
		}
		return nil, fmt.Errorf("scan asset row: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit tx: %w", err)
	}

	return asset, nil
}

// GetAssetByID looks up an asset by id without any brand scoping. Used only
// by the unauthenticated GET /assets/:assetId/url endpoint, which has no
// JWT to derive a brand_id from and instead must resolve it from the row
// itself before it can construct the brand-scoped R2 key and Valkey cache
// key. It deliberately runs outside of any RLS brand context (none is known
// yet) and returns only the narrow set of columns that endpoint needs.
func (s *AssetStore) GetAssetByID(ctx context.Context, assetID string) (*model.Asset, error) {
	const query = `
		SELECT id, brand_id, product_id, filename, r2_key, r2_key_lod0, r2_key_lod1, r2_key_lod2,
		       status, size_bytes, error_msg, created_at
		FROM assets
		WHERE id = @asset_id
		LIMIT 1
	`

	row := s.pool.QueryRow(ctx, query, pgx.NamedArgs{"asset_id": assetID})

	asset, err := scanAsset(row)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrAssetNotFound
		}
		return nil, fmt.Errorf("scan asset row: %w", err)
	}

	return asset, nil
}

// MarkAssetReadyParams are the fields needed to record successful LOD
// generation for an asset.
type MarkAssetReadyParams struct {
	AssetID   string
	BrandID   string
	R2KeyLOD0 string
	R2KeyLOD1 string
	R2KeyLOD2 string
}

// MarkAssetReady sets r2_key_lod0/1/2 and status='ready' on an asset row,
// scoped to brandID at both the application layer (WHERE clause) and the
// RLS layer (session variable), per the LOD worker pool's "after all three
// uploads" step in asset-service.md.
func (s *AssetStore) MarkAssetReady(ctx context.Context, p MarkAssetReadyParams) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := setBrandContext(ctx, tx, p.BrandID); err != nil {
		return err
	}

	const query = `
		UPDATE assets
		SET r2_key_lod0 = @r2_key_lod0,
		    r2_key_lod1 = @r2_key_lod1,
		    r2_key_lod2 = @r2_key_lod2,
		    status = 'ready',
		    error_msg = NULL
		WHERE id = @asset_id AND brand_id = @brand_id
	`

	tag, err := tx.Exec(ctx, query, pgx.NamedArgs{
		"asset_id":    p.AssetID,
		"brand_id":    p.BrandID,
		"r2_key_lod0": p.R2KeyLOD0,
		"r2_key_lod1": p.R2KeyLOD1,
		"r2_key_lod2": p.R2KeyLOD2,
	})
	if err != nil {
		return fmt.Errorf("update asset row to ready: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrAssetNotFound
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}

	return nil
}

// MarkAssetError sets status='error' and error_msg on an asset row, scoped
// to brandID at both the application layer (WHERE clause) and the RLS
// layer (session variable), per the LOD worker pool's failure handling.
func (s *AssetStore) MarkAssetError(ctx context.Context, brandID, assetID, errMsg string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := setBrandContext(ctx, tx, brandID); err != nil {
		return err
	}

	const query = `
		UPDATE assets
		SET status = 'error',
		    error_msg = @error_msg
		WHERE id = @asset_id AND brand_id = @brand_id
	`

	tag, err := tx.Exec(ctx, query, pgx.NamedArgs{
		"asset_id":  assetID,
		"brand_id":  brandID,
		"error_msg": errMsg,
	})
	if err != nil {
		return fmt.Errorf("update asset row to error: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrAssetNotFound
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}

	return nil
}

// scanAsset scans a single assets row into a model.Asset.
func scanAsset(row pgx.Row) (*model.Asset, error) {
	var a model.Asset
	err := row.Scan(
		&a.ID, &a.BrandID, &a.ProductID, &a.Filename, &a.R2Key,
		&a.R2KeyLOD0, &a.R2KeyLOD1, &a.R2KeyLOD2,
		&a.Status, &a.SizeBytes, &a.ErrorMsg, &a.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &a, nil
}

// setBrandContext sets the Postgres session variable that the assets
// table's row-level security policy checks. This is defense-in-depth on
// top of the application-layer brand_id WHERE filter — both layers are
// always required, per project non-negotiables.
func setBrandContext(ctx context.Context, tx pgx.Tx, brandID string) error {
	const query = `SELECT set_config('app.current_brand_id', @brand_id, true)`
	if _, err := tx.Exec(ctx, query, pgx.NamedArgs{"brand_id": brandID}); err != nil {
		return fmt.Errorf("set rls brand context: %w", err)
	}
	return nil
}
