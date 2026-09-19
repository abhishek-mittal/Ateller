# T001 — Scaffold Repository Structure

**Depends on:** Nothing — do this first  
**Agent skills:** `.claude/agents/go-services.md`

---

## What to build

Create the complete directory and file skeleton for the Atelier monorepo. No business logic — just the structure, go.mod, package.json, Dockerfile per service, and a working health check on each Go service.

---

## Directory structure to create

```
/cmd/space-api/main.go
/cmd/asset-service/main.go
/cmd/event-ingress/main.go
/cmd/brand-api/main.go

/internal/handler/          (empty, create .gitkeep)
/internal/store/            (empty)
/internal/store/queries/    (empty)
/internal/service/          (empty)
/internal/middleware/        (empty)
/internal/model/            (empty)

/migrations/                (empty)
/config/config.go           (env loader stub)
/web/src/components/        (empty)
/web/src/three/             (empty)
/web/src/gesture/           (empty)
/web/src/stores/            (empty)
```

---

## Go setup

Single `go.mod` at repo root, module name `github.com/provnak/atelier`.

Required dependencies (run `go get` for each):
- `github.com/gofiber/fiber/v2`
- `github.com/jackc/pgx/v5`
- `github.com/redis/go-redis/v9`
- `github.com/rs/zerolog`
- `go.opentelemetry.io/otel`
- `aws/aws-sdk-go-v2/service/s3`
- `pressly/goose/v3`

---

## Each main.go must

1. Load config from environment variables (via `/config/config.go`)
2. Set up zerolog with JSON output and timestamp
3. Set up OpenTelemetry tracer (stdout exporter for now)
4. Start Fiber (or net/http for asset-service) on the configured port
5. Register `GET /health` returning `{ "status": "ok", "service": "service-name" }`
6. Log startup message with service name and port

---

## Frontend setup

In `/web/`:
- `package.json` with Svelte 5, Vite, Zustand, Three.js r165+
- `vite.config.js` with dev proxy: `/spaces` → `http://localhost:8001`, `/assets` → `http://localhost:8002`, `/events` → `http://localhost:8003`
- `index.html` entry point
- `src/App.svelte` stub — just renders `<div id="app">Atelier</div>`

---

## Docker

One `Dockerfile` per service in `/cmd/{service}/Dockerfile`. Multi-stage build: Go builder → minimal scratch image. Expose the correct port.

`docker-compose.yml` at root — starts all 4 services + PostgreSQL + Valkey.

---

## Acceptance criteria

- `go build ./...` succeeds with no errors
- `curl localhost:8001/health` returns `{ "status": "ok" }`
- `curl localhost:8002/health` returns `{ "status": "ok" }`
- `curl localhost:8003/health` returns `{ "status": "ok" }`
- `curl localhost:8004/health` returns `{ "status": "ok" }`
- `npm run dev` in `/web/` starts Vite without errors
- `docker-compose up` starts all services and they pass health checks
