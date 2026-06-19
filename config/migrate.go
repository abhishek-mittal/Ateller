package config

import (
	"context"
	"database/sql"
	"fmt"
	"os"

	// Registers the "pgx" driver name with database/sql for goose to use.
	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/pressly/goose/v3"
	"github.com/rs/zerolog"
)

// migrationsDir is the location of the goose SQL migration files, relative
// to the working directory each service is run from (the repo root).
const migrationsDir = "migrations"

// RunDevMigrations applies any pending goose migrations against
// cfg.DatabaseURL, but only when running in development. It is a no-op in
// every other environment so that production deploys always run migrations
// as an explicit, separate step rather than at application startup.
//
// env is the value of the APP_ENV environment variable (or equivalent);
// migrations run only when env is "" or "development".
func RunDevMigrations(ctx context.Context, log zerolog.Logger, cfg *Config) error {
	env := getEnv("APP_ENV", "development")
	if env != "development" {
		log.Info().Str("app_env", env).Msg("skipping dev migrations (not in development)")
		return nil
	}

	if cfg.DatabaseURL == "" {
		log.Warn().Msg("DATABASE_URL not set, skipping dev migrations")
		return nil
	}

	db, err := sql.Open("pgx", cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("open database for migrations: %w", err)
	}
	defer db.Close()

	if err := db.PingContext(ctx); err != nil {
		return fmt.Errorf("ping database for migrations: %w", err)
	}

	if err := goose.SetDialect("postgres"); err != nil {
		return fmt.Errorf("set goose dialect: %w", err)
	}

	dir := migrationsDirFromEnv()

	if err := goose.UpContext(ctx, db, dir); err != nil {
		return fmt.Errorf("run pending migrations: %w", err)
	}

	log.Info().Msg("dev migrations applied (or already up to date)")
	return nil
}

// migrationsDirFromEnv allows overriding the migrations directory in tests
// or non-standard working directories via MIGRATIONS_DIR; defaults to the
// repo-root-relative "migrations" directory.
func migrationsDirFromEnv() string {
	if dir := os.Getenv("MIGRATIONS_DIR"); dir != "" {
		return dir
	}
	return migrationsDir
}
