# T002 — Database Migrations

**Depends on:** T001  
**Agent skills:** `.claude/agents/database.md`

---

## What to build

Write all SQL migration files for the PostgreSQL schema and TimescaleDB analytics tables. Run them against a local Postgres instance to verify they apply and roll back cleanly.

---

## Files to create

```
/migrations/0001_brands.up.sql
/migrations/0001_brands.down.sql
/migrations/0002_brand_users.up.sql
/migrations/0002_brand_users.down.sql
/migrations/0003_spaces.up.sql
/migrations/0003_spaces.down.sql
/migrations/0004_products.up.sql
/migrations/0004_products.down.sql
/migrations/0005_assets.up.sql
/migrations/0005_assets.down.sql
/migrations/0006_timescaledb.up.sql
/migrations/0006_timescaledb.down.sql
```

Full SQL for each is in `__specs__/domains/database.md` — copy it exactly.

---

## Also create

`/config/migrate.go` — a small Go binary (or init function) that calls goose to run pending migrations on startup in development. In production, migrations are run as a separate step before deploying.

---

## Acceptance criteria

- `goose -dir migrations postgres "$DATABASE_URL" up` applies all 6 migrations with no errors
- `goose -dir migrations postgres "$DATABASE_URL" down-to 0` rolls all back with no errors
- After applying: all tables exist, RLS is enabled on spaces/products/assets
- TimescaleDB hypertable and both continuous aggregates exist
- Re-running `up` is idempotent (goose tracks applied migrations)
