# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status: pre-implementation

This repo currently contains **specs and agent instructions only** — no `/cmd`, `/internal`, `/web`, or `go.mod`/`package.json` exist yet. There are no build, lint, or test commands to run because there is no code. The repo structure below (under "Repo Structure") describes where code *will* live once implementation starts, based on `docs/02-technical/TECH-SPEC.md`.

When asked to scaffold or implement a service, follow the contracts, schema, and conventions in `docs/02-technical/TECH-SPEC.md` and the relevant skill file (see table below) rather than inventing new structure.

---

## Project Identity

**Atelier** — spatial commerce platform by Provnak.com.
Luxury brands lease virtual 3D spaces. Customers navigate with hand gestures in a standard browser. No app, no headset, no mouse. Camera processing is entirely on-device — nothing leaves the browser.

Full product context: `docs/01-product/PRD.md` · `docs/03-experience/EXPERIENCE-SPEC.md` · `docs/04-gtm/GTM-BRIEF.md`. Index of all docs: `docs/INDEX.md`.

---

## Tech Stack (locked — never suggest alternatives)

```
Frontend    Svelte 5 · Vite · Zustand · Three.js r165+ · MediaPipe Hands/Face
Backend     Go · Fiber v2 · pgx/v5 · go-redis/v9 (Valkey) · zerolog · OpenTelemetry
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

Full endpoint contracts, request/response shapes, and the Postgres/TimescaleDB schema: `docs/02-technical/TECH-SPEC.md` §3–4.

---

## Non-Negotiables (never violate — no exceptions)

**Privacy**
- Camera feed and landmark data never leave the browser — ever
- No MediaPipe output sent to any server
- Only these analytics events reach the server: dwell duration, zoom depth, card layer name

**Multi-tenancy**
- Every DB query on brand-owned data includes `brand_id` filter
- Every R2 key prefixed `brands/{brandId}/`
- Every Valkey key namespaced `brand:{brandId}:`
- JWT `brand_id` claim is the only trusted brand identity — never URL params

**Go**
- `zerolog` for all logging — never `fmt.Println` or `log.Printf`
- `pgx/v5` named parameters — never `$1` positional or `fmt.Sprintf` SQL
- `otel.Tracer()` span on every HTTP handler
- No ORM — raw SQL only, in `/internal/store/queries/`

**Frontend**
- Three.js objects never in Svelte stores or reactive state
- Product cards always `pointer-events: none`
- No bold font weights in product cards
- No spring/bounce — ease-out only, 300–400ms

**Security**
- No hardcoded secrets — all via environment variables
- Validate all request bodies before business logic
- Never return stack traces to clients

---

## Repo Structure (target — to be created during implementation)

```
/cmd/{service}/main.go
/internal/handler/
/internal/store/
/internal/store/queries/
/internal/service/
/internal/middleware/
/internal/model/
/migrations/
/config/
/web/src/components/
/web/src/three/
/web/src/gesture/
/web/src/stores/
/docs/
```

---

## Domain Skill Files — Load These Per Task

When starting work in a specific domain, tell Claude: "load the skill at docs/05-agent-skills/[file]"

| Domain | Skill File |
|---|---|
| Go microservices | `docs/05-agent-skills/01-skill-go-services.md` |
| Gesture engine (MediaPipe) | `docs/05-agent-skills/02-skill-gesture-engine.md` |
| Three.js renderer | `docs/05-agent-skills/03-skill-three-js-renderer.md` |
| Svelte UI | `docs/05-agent-skills/04-skill-svelte-ui.md` |
| Database & migrations | `docs/05-agent-skills/05-skill-database.md` |
| Asset pipeline | `docs/05-agent-skills/06-skill-asset-pipeline.md` |
| Privacy & security | `docs/05-agent-skills/07-skill-privacy-security.md` |

These same seven domains also exist as sub-agents in `.claude/agents/` (`go-services.md`, `gesture-engine.md`, `three-js-renderer.md`, `svelte-ui.md`, `database.md`, `asset-pipeline.md`, `privacy-security.md`) — Claude Code loads them automatically when working in the relevant domain.

`.github/copilot-instructions.md` mirrors this file's rules for GitHub Copilot. If you change a Non-Negotiable, Tech Stack entry, or service contract here, update that file too so the two stay in sync.

---

## Standard Go Handler Pattern

```go
func (h *Handler) MethodName(c *fiber.Ctx) error {
    ctx, span := otel.Tracer("service-name").Start(c.Context(), "MethodName")
    defer span.End()

    brandID := c.Locals("brand_id").(string)

    log := zerolog.Ctx(ctx).With().Str("brand_id", brandID).Logger()

    var req RequestStruct
    if err := c.BodyParser(&req); err != nil {
        return fiber.ErrBadRequest
    }
    if err := validate.Struct(req); err != nil {
        return c.Status(400).JSON(validationErrors(err))
    }

    result, err := h.service.DoThing(ctx, brandID, req)
    if err != nil {
        log.Error().Err(err).Msg("failed to do thing")
        return fiber.ErrInternalServerError
    }

    return c.JSON(result)
}
```
