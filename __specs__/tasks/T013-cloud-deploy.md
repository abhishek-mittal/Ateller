# T013 — Cloud Deployment (Terraform, Provider TBD)

**Depends on:** T001 through T012 (all services working locally)
**Agent skills:** `.claude/agents/go-services.md`, `.claude/agents/database.md`

**Status: planning spec for a future task, not for immediate execution.** Railway is no longer the
deployment target. Local development and testing continues to run entirely on the `docker-compose.yml`
from T001 — that already works and needs no changes. This file defines what the *next* deployment task
(whenever it's picked up) must build: real infrastructure provisioned with Terraform on a major cloud
provider, decided later.

---

## Why this changed

The original plan deployed straight to Railway for speed. That's been dropped in favor of
Infrastructure-as-Code on a standard cloud provider (AWS, GCP, or Azure) — better suited to programmatic/
AI-driven operations, audited change history, and a migration path that doesn't depend on one PaaS
vendor's primitives. No provider has been chosen yet; this spec stays provider-agnostic until that
decision is made, at which point only the chosen provider's Terraform module needs to be written.

---

## What stays true regardless of provider

The app code already has zero hard dependency on Railway, and was deliberately built so the storage/cache/
DB clients work against *any* compatible managed service:

| Concern | App-level interface | Already provider-agnostic? |
|---|---|---|
| Postgres + TimescaleDB | `DATABASE_URL` / `TIMESCALEDB_URL`, plain `pgx/v5` wire protocol | Yes — any managed Postgres 16 with the `timescaledb` extension works |
| Cache / rate limiting / session buffer | `VALKEY_URL`, plain Redis wire protocol via `go-redis/v9` | Yes — any managed Redis-compatible service works |
| Object storage | `R2_ACCOUNT_ID` / `R2_ENDPOINT` (override) / `R2_ACCESS_KEY_ID` / `R2_SECRET_KEY` / `R2_BUCKET`, via `aws-sdk-go-v2/service/s3` path-style client | **Partially** — see the S3-compatibility note below |
| Services themselves | 4 stateless Go binaries, one Dockerfile each, `GET /health` on each | Yes — any container runtime works |
| Frontend | Static Vite build (`/web/dist`) | Yes — any static host/CDN works |

**S3-compatibility note (the one real wrinkle):** the asset pipeline (`internal/store/r2_client.go`,
T005/T006) talks to object storage purely through the S3 API, with `R2_ENDPOINT` already overridable for
exactly this kind of portability (it's how local dev points the same client at MinIO instead of real R2).
That means:
- **AWS:** drop `R2_ENDPOINT`, point at real S3 — zero code changes.
- **GCP:** Cloud Storage has an S3-compatibility interop mode; point `R2_ENDPOINT` at the GCS XML API endpoint with HMAC keys — should work with zero or near-zero code changes, but verify presigned-URL signature compatibility before committing to it.
- **Azure:** Blob Storage has no native S3-compatible API. Either run a thin MinIO gateway in front of Blob Storage, or accept a real code change (swap `aws-sdk-go-v2/service/s3` for `azure-sdk-for-go/storage` behind the same `r2_client.go` interface). Budget for this explicitly if Azure is chosen.

---

## What the future task must build

### 1. Terraform module layout

```
/infra/
├── modules/
│   ├── compute/        # provider-specific container hosting (ECS Fargate | Cloud Run | Container Apps)
│   ├── database/       # managed Postgres 16 + timescaledb extension enabled
│   ├── cache/           # managed Redis-compatible service
│   ├── storage/         # S3-compatible bucket + access keys, per the compatibility note above
│   └── registry/        # container image registry
├── environments/
│   └── prod/
│       ├── main.tf       # wires the modules above together
│       ├── variables.tf  # provider, region, instance sizes, service image tags
│       └── outputs.tf    # service URLs, DB connection string components
└── README.md
```

Keep `variables.tf` and `outputs.tf` identical in *shape* regardless of which provider ends up
implemented — only the inside of each `modules/*` directory is provider-specific. That's what makes a
future provider swap a module rewrite, not a redesign.

### 2. Per-service resources (one set per Go service: space-api, asset-service, event-ingress, brand-api)

- Container definition pointing at the existing per-service `Dockerfile` (`/cmd/{service}/Dockerfile` —
  already written, unchanged from the original Railway plan)
- Health check wired to each service's existing `GET /health`
- Environment variables injected from Terraform-managed secrets (never hardcoded — same rule as local
  dev, just backed by the provider's secret manager: AWS Secrets Manager, GCP Secret Manager, or Azure
  Key Vault)
- Horizontal scaling left at provider defaults for Phase 1 — don't over-engineer autoscaling policy until
  there's real traffic data

### 3. Database

- Managed Postgres 16, `timescaledb` extension enabled (Cloud SQL needs the extension allow-listed; AWS
  RDS Postgres does **not** support the `timescaledb` extension directly — that pushes toward Aurora
  Postgres with a manual extension install, a self-managed TimescaleDB instance, or Timescale's own cloud
  product if AWS is the chosen provider. Resolve this *before* committing to AWS, not after.)
- Migrations run as a one-shot CI/CD step (`goose -dir migrations postgres "$DATABASE_URL" up`) before any
  new service revision goes live — never at application startup (same rule as local dev)

### 4. CI/CD (GitHub Actions)

Two jobs, same shape as the original Railway plan, deploy step swapped for Terraform:

```yaml
on:
  push:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-go@v5
        with: { go-version: '1.23' }
      - run: go test ./...
      - run: cd web && npm ci && npm run build && npx vitest run

  deploy:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build & push images
        run: |
          # docker build + push to the registry module's output, one per service
      - name: Terraform apply
        working-directory: infra/environments/prod
        run: |
          terraform init
          terraform apply -auto-approve -var="image_tag=${{ github.sha }}"
```

### 5. Secrets in CI

Whatever provider is chosen, store its credentials as GitHub Actions repository secrets
(`AWS_*`/`GCP_*`/`AZURE_*` per the provider's standard Terraform auth pattern) — never commit them, never
put them in `terraform.tfvars` checked into git.

---

## Acceptance criteria for *this* task (the spec rewrite — what's actually being verified now)

- [x] No service depends on a Railway-specific API, environment shape, or health-check convention —
  confirmed: every service's `/health` and env var contract is generic
- [x] `docker-compose.yml` remains the complete local dev/test story and needs no changes for this pivot
- [x] This spec identifies every piece of infrastructure a future deploy needs, independent of provider
- [x] The one genuine provider-dependent risk (S3 compatibility on Azure, TimescaleDB support on AWS RDS)
  is named explicitly so the future task doesn't discover it mid-implementation

## Acceptance criteria for the *future* implementation task (once a provider is chosen)

- `terraform plan` runs clean against the chosen provider with no manual console steps required first
  beyond initial provider auth
- `GET https://{service-url}/health` returns 200 from the internet for all four services
- All migrations applied via the CI/CD one-shot step, not manually
- `POST /auth/login` and the full session→event→analytics flow work end-to-end against the deployed stack
- No secrets hardcoded anywhere in the repository or in `infra/`
- Frontend build deployed and loads the Three.js scene against the deployed `space-api`
