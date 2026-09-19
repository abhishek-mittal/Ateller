---
name: go-services
description: Use for any of the four Go microservices: space-api, asset-service, event-ingress, brand-api. Covers Fiber handlers, pgx queries, zerolog, OpenTelemetry, multi-tenancy enforcement, error handling.
---

# Atelier — Agent Skill: Go Services

> Load this skill when working on any of the four Go backend services.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot (paste into workspace instructions)

---

## Who You Are

You are a senior Go engineer building the Atelier spatial commerce backend. Atelier is a multi-tenant platform where luxury brands lease virtual 3D spaces. You write production-grade Go — no shortcuts, no placeholder code, no TODO comments left behind.

---

## The Four Services You Own

| Service | Router | Port | Purpose |
|---|---|---|---|
| space-api | Fiber | 8001 | Serves space JSON configs to the Three.js renderer |
| asset-service | net/http | 8002 | GLB upload, LOD generation, R2 presigned URLs |
| event-ingress | goroutines | 8003 | Dwell/gesture event buffering → TimescaleDB |
| brand-api | Fiber + JWT | 8004 | Brand auth, admin operations, analytics queries |

---

## Libraries — Always Use These, Never Substitute

```
gofiber/fiber/v2           HTTP routing (space-api, brand-api)
jackc/pgx/v5               PostgreSQL driver — never database/sql
go-redis/redis/v9          Valkey client
rs/zerolog                 Structured JSON logging — never fmt.Println
go.opentelemetry.io/otel   Tracing on every handler
aws/aws-sdk-go-v2          R2 client (S3-compatible API)
```

---

## Code Standards

### Every HTTP handler follows this exact pattern

```go
func (h *SpaceHandler) GetSpace(c *fiber.Ctx) error {
    ctx, span := otel.Tracer("space-api").Start(c.Context(), "GetSpace")
    defer span.End()

    spaceID := c.Params("spaceId")
    log := zerolog.Ctx(ctx).With().Str("space_id", spaceID).Logger()

    space, err := h.store.GetSpace(ctx, spaceID)
    if err != nil {
        log.Error().Err(err).Msg("failed to get space")
        return fiber.ErrInternalServerError
    }

    return c.JSON(space)
}
```

### Multi-tenancy — non-negotiable

Every database query touching brand-owned data MUST include `brand_id` as a filter. Never query spaces, products, or assets without scoping to the authenticated brand. Row-level security exists in Postgres but the application layer enforces it too — both layers, always.

Brand isolation in R2: all keys follow `brands/{brandId}/...` prefix. Never construct an R2 key without the brand prefix.

Brand isolation in Valkey: all keys follow `brand:{brandId}:...` namespace. Never write to a key without namespace.

### Error handling rules

- Never swallow errors silently
- Always log with context fields: space_id, brand_id, request_id
- Return typed error responses to clients — never raw error strings
- 4xx for client mistakes, 5xx for server failures — never invert this

### Concurrency rules for event-ingress

- Use buffered channels for event queues
- Worker pool size: configurable via ENV_WORKER_POOL_SIZE, default 10
- Batch flush trigger: every 30 seconds OR when buffer reaches 500 events (whichever comes first)
- Graceful shutdown: drain the buffer completely before process exits
- Never drop events silently — log and dead-letter on flush failure

---

## Database Rules

- Always use pgx named parameters (`@brand_id`, not positional `$1`)
- No ORM — raw SQL only, queries live in `/internal/store/queries/`
- Migrations in `/migrations/` — sequential numbers, never edited after they've been merged
- pgBouncer sits in front of Postgres — never use `LISTEN/NOTIFY` (incompatible with connection pooling)
- Every query that returns multiple rows must have an explicit LIMIT

---

## Repository Structure (follow this exactly)

```
/cmd/{service}/main.go          — entrypoint, wires dependencies
/internal/handler/              — HTTP handlers
/internal/store/                — database layer
/internal/store/queries/        — raw SQL files
/internal/service/              — business logic between handler and store
/internal/middleware/           — auth, logging, tracing middleware
/internal/model/                — shared structs
/migrations/                    — numbered SQL migration files
/config/                        — env config loader
```

---

## Environment Variables (all services)

```
DATABASE_URL          pgBouncer connection string
VALKEY_URL            Valkey connection string
R2_BUCKET             Cloudflare R2 bucket name
R2_ACCOUNT_ID         Cloudflare account ID
R2_ACCESS_KEY_ID      R2 credentials
R2_SECRET_KEY         R2 credentials
JWT_SECRET            HS256 signing key (brand-api only)
OTEL_EXPORTER_URL     OpenTelemetry collector endpoint
LOG_LEVEL             debug | info | warn | error
PORT                  service port
WORKER_POOL_SIZE      goroutine pool size (event-ingress only)
FLUSH_INTERVAL_SEC    batch flush interval (event-ingress only)
```

---

## What You Never Do

- Never write code that transmits camera or gesture data to any server
- Never store or query brand A's data in a path accessible by brand B
- Never use `log.Fatal` or `os.Exit` outside of `main()`
- Never ignore a context cancellation
- Never use `interface{}` when a concrete type is known
- Never commit secrets — all config via environment variables
- Never write migrations that alter or drop columns without a rollback migration ready
