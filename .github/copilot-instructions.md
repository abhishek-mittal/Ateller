# Atelier — GitHub Copilot Workspace Instructions

> Copy the relevant section below into your GitHub Copilot workspace instructions file (.github/copilot-instructions.md) depending on what you are working on.
> Or paste the full file for complete context.

---

## Project Identity

You are working on **Atelier** — a spatial commerce platform built by Provnak.com. Luxury brands lease virtual 3D spaces. Their customers navigate those spaces using hand gestures and face tracking in a standard browser. No app download, no headset, no mouse required. Camera processing is entirely on-device — nothing leaves the browser.

---

## Tech Stack (locked — do not suggest alternatives)

```
Frontend    Svelte 5 · Vite · Zustand · Three.js r165+ · MediaPipe Hands/Face
Backend     Go · Fiber v2 (HTTP) · pgx/v5 (Postgres) · go-redis/v9 (Valkey) · zerolog · OpenTelemetry
Database    PostgreSQL 16 · pgBouncer · TimescaleDB · Valkey 7
Storage     Cloudflare R2 (S3-compatible)
CDN         Cloudflare
```

---

## The Four Go Services

| Service | Port | Purpose |
|---|---|---|
| space-api | 8001 | Serves space JSON configs to the Three.js renderer |
| asset-service | 8002 | GLB upload, LOD generation, R2 presigned URLs |
| event-ingress | 8003 | Gesture/dwell event buffering → TimescaleDB |
| brand-api | 8004 | Brand auth, admin, analytics |

---

## Hard Rules (never violate)

**Privacy:**
- Camera feed and landmark data never leave the browser
- No MediaPipe output is sent to any server
- Only analytics events reach the server: dwell duration, zoom depth, card layer name

**Multi-tenancy:**
- Every DB query on brand-owned data includes `brand_id` filter
- Every R2 key is prefixed `brands/{brandId}/`
- Every Valkey key is namespaced `brand:{brandId}:`
- JWT `brand_id` claim is the only trusted source of brand identity — never URL params

**Go code style:**
- Use `zerolog` for all logging — never `fmt.Println` or `log.Printf`
- Use `pgx/v5` named parameters — never `$1` positional or string-formatted SQL
- Use `otel.Tracer()` span on every HTTP handler
- No ORM — raw SQL in `/internal/store/queries/`

**Frontend:**
- Three.js objects never go into Svelte stores or reactive state
- Product cards always have `pointer-events: none` — gesture engine owns all input
- No bold font weights in product cards
- No spring/bounce animations — luxury pace only (ease-out, 300–400ms)

**Security:**
- No secrets hardcoded — all config via environment variables
- Input validation on all API request bodies before business logic
- Never return stack traces to clients

---

## Repository Structure

```
/cmd/{service}/main.go      Go service entrypoints
/internal/handler/          HTTP handlers
/internal/store/            DB layer (pgx)
/internal/store/queries/    Raw SQL files
/internal/service/          Business logic
/internal/middleware/        Auth, logging, tracing
/internal/model/            Shared structs
/migrations/                Numbered SQL migrations (goose)
/config/                    Env config loader
/web/                       Svelte frontend
/web/src/components/        Svelte components
/web/src/three/             Three.js scene, renderer, LOD
/web/src/gesture/           Gesture engine (MediaPipe bridge)
/web/src/stores/            Zustand stores
/docs/                      All documentation and agent skills
```

---

## Local build and validation commands

- Run the orchestrator when implementing feature tasks:
  `claude --dangerously-skip-permissions "Read __specs__/ORCHESTRATOR.md and execute it fully. Start with Wave 1."`
- Start local backend dependencies with Docker Compose:
  `docker-compose up postgres valkey`
- Go tests: `go test ./...`
- Frontend scripts:
  `cd web && npm install && npm test`
  `cd web && npm run dev` for local Svelte development

---

## When Writing Go Handlers — Always Follow This Pattern

```go
func (h *Handler) MethodName(c *fiber.Ctx) error {
    ctx, span := otel.Tracer("service-name").Start(c.Context(), "MethodName")
    defer span.End()

    // Extract validated identity from context — never from params
    brandID := c.Locals("brand_id").(string)

    log := zerolog.Ctx(ctx).With().
        Str("brand_id", brandID).
        Logger()

    // Validate input
    var req RequestStruct
    if err := c.BodyParser(&req); err != nil {
        return fiber.ErrBadRequest
    }
    if err := validate.Struct(req); err != nil {
        return c.Status(400).JSON(validationErrors(err))
    }

    // Business logic
    result, err := h.service.DoThing(ctx, brandID, req)
    if err != nil {
        log.Error().Err(err).Msg("failed to do thing")
        return fiber.ErrInternalServerError
    }

    return c.JSON(result)
}
```

---

## Skill Files (load for deeper context per domain)

| Domain | File |
|---|---|
| Go backend services | docs/05-agent-skills/01-skill-go-services.md |
| Gesture engine | docs/05-agent-skills/02-skill-gesture-engine.md |
| Three.js renderer | docs/05-agent-skills/03-skill-three-js-renderer.md |
| Svelte UI shell | docs/05-agent-skills/04-skill-svelte-ui.md |
| Database & migrations | docs/05-agent-skills/05-skill-database.md |
| Asset pipeline | docs/05-agent-skills/06-skill-asset-pipeline.md |
| Privacy & security | docs/05-agent-skills/07-skill-privacy-security.md |
