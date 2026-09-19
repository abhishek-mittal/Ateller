# Atelier — Agent Skills Index

> These files are the instruction set for AI coding agents (Claude, Copilot) working on this project.
> Load the relevant skill file at the start of every coding session.

---

## How To Use

**With Claude Code / Claude Cowork:**
Start your session with: "Load the Atelier [skill name] skill from docs/05-agent-skills/"

**With GitHub Copilot:**
Copy `00-COPILOT-INSTRUCTIONS.md` content into `.github/copilot-instructions.md` in the repo root.
For deeper context on a specific domain, also paste the relevant skill file.

---

## Skills

| # | File | Load When Working On |
|---|---|---|
| 00 | [00-COPILOT-INSTRUCTIONS.md](00-COPILOT-INSTRUCTIONS.md) | Always — base context for Copilot |
| 01 | [01-skill-go-services.md](01-skill-go-services.md) | Any of the 4 Go microservices |
| 02 | [02-skill-gesture-engine.md](02-skill-gesture-engine.md) | MediaPipe, gesture classification, smoothing, camera bridge |
| 03 | [03-skill-three-js-renderer.md](03-skill-three-js-renderer.md) | 3D scene, materials, lighting, LOD, product card positioning |
| 04 | [04-skill-svelte-ui.md](04-skill-svelte-ui.md) | UI shell, consent banner, onboarding, product cards |
| 05 | [05-skill-database.md](05-skill-database.md) | Postgres schema, TimescaleDB, migrations, Valkey keys |
| 06 | [06-skill-asset-pipeline.md](06-skill-asset-pipeline.md) | GLB upload, LOD generation, R2 storage, presigned URLs |
| 07 | [07-skill-privacy-security.md](07-skill-privacy-security.md) | Any work touching camera data, auth, tenancy, user data |

---

## Quick Reference — What Never Changes

```
Camera data stays in browser          — MediaPipe is local only
brand_id filters every DB query       — multi-tenancy is non-negotiable
R2 keys: brands/{brandId}/...         — never cross-prefix
Valkey keys: brand:{brandId}:...      — always namespaced
JWT brand_id claim = only trusted ID  — never URL params
Three gestures only                   — pan, zoom, select
No bold in product cards              — luxury = restraint
No spring/bounce animations           — ease-out, 300–400ms
```
