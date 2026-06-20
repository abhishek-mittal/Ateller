// Package store contains the database access layer. No business logic
// lives here — only queries against Postgres (via pgx/v5) and Valkey.
package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/provnak/atelier/internal/model"
)

// ErrUserNotFound is returned by GetUserByEmail when no brand_users row
// matches the given email. Callers must treat this identically to a
// password mismatch in any response surfaced to clients, to avoid
// leaking whether an email is registered.
var ErrUserNotFound = errors.New("user not found")

// AuthStore is the database access layer for brand admin authentication.
type AuthStore struct {
	pool *pgxpool.Pool
}

// NewAuthStore builds an AuthStore backed by the given pgx connection pool.
func NewAuthStore(pool *pgxpool.Pool) *AuthStore {
	return &AuthStore{pool: pool}
}

// GetUserByEmail looks up a brand_users row by email. Returns
// ErrUserNotFound if no row matches.
func (s *AuthStore) GetUserByEmail(ctx context.Context, email string) (*model.BrandUser, error) {
	const query = `
		SELECT id, brand_id, email, password, role, last_login, created_at
		FROM brand_users
		WHERE email = @email
		LIMIT 1
	`

	rows, err := s.pool.Query(ctx, query, pgx.NamedArgs{"email": email})
	if err != nil {
		return nil, fmt.Errorf("query brand_users by email: %w", err)
	}
	defer rows.Close()

	user, err := pgx.CollectExactlyOneRow(rows, func(row pgx.CollectableRow) (model.BrandUser, error) {
		var u model.BrandUser
		err := row.Scan(&u.ID, &u.BrandID, &u.Email, &u.PasswordHash, &u.Role, &u.LastLogin, &u.CreatedAt)
		return u, err
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrUserNotFound
		}
		return nil, fmt.Errorf("scan brand_users row: %w", err)
	}

	return &user, nil
}

// UpdateLastLogin sets brand_users.last_login to NOW() for the given user id.
func (s *AuthStore) UpdateLastLogin(ctx context.Context, userID string) error {
	const query = `
		UPDATE brand_users
		SET last_login = NOW()
		WHERE id = @id
	`

	if _, err := s.pool.Exec(ctx, query, pgx.NamedArgs{"id": userID}); err != nil {
		return fmt.Errorf("update brand_users.last_login: %w", err)
	}

	return nil
}
