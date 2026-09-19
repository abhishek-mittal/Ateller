# Atelier — Documentation Index

> A Provnak.com Product · Working name: Atelier
> Last updated: 2026-06-19

---

## What Is Atelier

A spatial commerce platform. Luxury brands lease virtual 3D spaces. Their customers navigate with hand gestures in a standard browser — no app, no headset, no mouse required.

---

## Documents

| # | Document | Status | Description |
|---|---|---|---|
| 01 | [Product Requirements (PRD)](01-product/PRD.md) | Draft | Vision, users, scope, success metrics, constraints |
| 02 | [Technical Specification](02-technical/TECH-SPEC.md) | Draft | Full stack, Go services, DB schema, gesture engine, asset pipeline |
| 03 | [Experience Specification](03-experience/EXPERIENCE-SPEC.md) | Draft | Interaction grammar, card system, moods, onboarding, design laws |
| 04 | [Go-To-Market Brief](04-gtm/GTM-BRIEF.md) | Draft | First brand target, pilot structure, pricing, pitch narrative |

---

## Stack At A Glance

```
Client      Three.js · MediaPipe · Svelte · Vite · Zustand
Edge        Cloudflare CDN · Cloudflare R2
Backend     Go · Fiber (4 services)
Database    PostgreSQL · pgBouncer · TimescaleDB · Valkey
```

---

## Open Decisions (Across All Docs)

- [ ] Embed (iframe) vs standalone URL per space — PRD §8
- [ ] Phase 1 requires brand admin portal or Provnak ops manual config — PRD §8
- [ ] Pilot pricing model — GTM §4
- [ ] First pilot brand — GTM §7
- [ ] Space JSON schema full reference — Tech §5 (→ experience/SPACE-SCHEMA.md, not yet written)
- [ ] Trademark search on "Atelier" under Provnak
