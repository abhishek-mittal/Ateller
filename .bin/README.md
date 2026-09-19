# `.bin/dev` — Local Development Orchestrator

`.bin/dev` brings up local infrastructure (Postgres + TimescaleDB, Valkey, MinIO as an R2 stand-in) via Docker Compose, applies database migrations, seeds fixture data, then starts the four Go services and the Vite dev server natively for a fast iteration loop.

## Quick start

```bash
# Make sure the script is executable (one-time)
chmod +x .bin/dev

# Start everything
./.bin/dev up

# Open the customer-facing experience
open http://localhost:5173
```

## Commands

| Command | Description |
|---|---|
| `./.bin/dev up` | Start infra, run migrations, seed data, start Go services + Vite dev server |
| `./.bin/dev down` | Stop native Go/Vite processes and pause infra containers (data is kept) |
| `./.bin/dev stop` | Alias for `down` — stops everything at once |
| `./.bin/dev restart` | Run `down` then `up` |
| `./.bin/dev status` | Show which native processes and infra containers are running |
| `./.bin/dev logs` | Tail all service logs |
| `./.bin/dev logs <service>` | Tail one service log: `space-api`, `asset-service`, `event-ingress`, `brand-api`, or `web` |
| `./.bin/dev migrate` | Run pending goose migrations only |
| `./.bin/dev seed` | Re-insert the dev fixture brand/space/product (idempotent) |
| `./.bin/dev reset` | **Destructive**: wipe Postgres + MinIO volumes and start fresh |
| `./.bin/dev help` | Show usage |

## Service endpoints after `up`

| Service | URL |
|---|---|
| Web (Vite) | http://localhost:5173 |
| space-api | http://localhost:8001/health |
| asset-service | http://localhost:8002/health |
| event-ingress | http://localhost:8003/health |
| brand-api | http://localhost:8004/health |
| MinIO console | http://localhost:9101 (user/pass: `atelier` / `atelier-dev-secret`) |

## Logs and runtime files

`.bin/dev` writes to `.bin/.run/`:

- `.bin/.run/logs/<service>.log` — per-service log output
- `.bin/.run/pids/<service>.pid` — process IDs for native services

These files are created automatically and are safe to delete when the stack is down.

## Configuration

`.bin/dev` reads environment variables from `.env` in the repo root if present, otherwise falls back to localhost defaults matching `docker-compose.yml`.

Copy `.env.example` to `.env` to override:

```bash
cp .env.example .env
```

Key variables:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://atelier:atelier@localhost:5433/atelier?sslmode=disable` | Postgres connection |
| `VALKEY_URL` | `redis://localhost:6380` | Valkey connection |
| `JWT_SECRET` | `dev-secret-change-me` | Brand admin JWT signing |
| `SESSION_JWT_SECRET` | `dev-secret-change-me` | Customer session token signing |
| `R2_ENDPOINT` | `http://localhost:9100` | S3-compatible object storage |
| `R2_BUCKET` | `atelier-assets` | Asset bucket name |
| `LOD_WORKER_COUNT` | `2` | Number of LOD generator workers |
| `FLUSH_INTERVAL_SEC` | `30` | Analytics batch flush interval |
| `LOG_LEVEL` | `info` | Go service log level |

## Troubleshooting

### A service fails to start

Check its log:

```bash
./.bin/dev logs <service>
```

Common causes:

- Postgres or Valkey not healthy yet — wait a few seconds and run `./.bin/dev up` again
- Port already in use — another process is bound to the service port
- Migrations out of date — run `./.bin/dev migrate`

### Reset everything

```bash
./.bin/dev reset
```

This destroys local Postgres and MinIO data and re-runs the full `up` flow. You will be asked to type `reset` to confirm.

### Use the full Docker Compose stack instead

If you want to test the production-like container build rather than the native fast-iteration loop:

```bash
docker compose up --build
```

This builds and runs all services as containers using the `Dockerfile`s in `cmd/<service>/`.
