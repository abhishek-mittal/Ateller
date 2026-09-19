# Atelier — Agent Specs Index

This folder contains the complete implementation specs for all coding agents working on Atelier.

## Structure

```
__specs__/
├── INDEX.md                  ← you are here
├── services/                 ← one spec per Go service (big picture + all endpoints)
│   ├── space-api.md
│   ├── asset-service.md
│   ├── event-ingress.md
│   └── brand-api.md
├── domains/                  ← one spec per frontend/infra domain
│   ├── gesture-engine.md
│   ├── three-js-renderer.md
│   ├── svelte-ui.md
│   └── database.md
└── tasks/                    ← atomic, one-agent-one-task implementation specs
    ├── T001-scaffold-repo.md
    ├── T002-database-migrations.md
    ├── T003-space-api-core.md
    ├── T004-brand-api-auth.md
    ├── T005-asset-upload.md
    ├── T006-lod-worker.md
    ├── T007-event-ingress.md
    ├── T008-gesture-engine.md
    ├── T009-three-js-renderer.md
    ├── T010-svelte-shell.md
    ├── T011-product-cards.md
    ├── T012-brand-analytics.md
    └── T013-cloud-deploy.md
```

## How to use

- Give an agent the relevant **service spec** for full context on a service before starting work
- Give an agent a **task spec** when you want exactly one thing implemented end-to-end
- Load the matching **domain skill** from `.claude/agents/` alongside any task spec

## Build order (Phase 1)

T001 → T002 → T003 + T004 (parallel) → T005 → T006 → T007 → T008 + T009 (parallel) → T010 → T011 → T012 → T013
