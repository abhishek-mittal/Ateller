# Atelier — Product Requirements Document

> Version: 0.1 · Status: Draft · Date: 2026-06-19
> Parent Organisation: Provnak.com
> Product Name: Atelier (working name)

---

## 1. Product Vision

Atelier is a spatial commerce platform. Luxury brands lease virtual 3D spaces through Atelier, and their customers visit those spaces to navigate, inspect, and experience products using natural hand gestures and face tracking — with no mouse, no trackpad, and no friction.

The camera processes entirely on the customer's device. No tracking data ever leaves the browser. This is the trust foundation of the product.

Atelier is not a 3D product viewer. It is a presence layer — the equivalent of walking into a flagship boutique, except the boutique is always open, always immersive, and available to anyone with a browser and a webcam.

**The core belief:** Luxury customers do not want to click through a grid. They want to be shown. Atelier gives brands the ability to show — at scale, with zero physical infrastructure.

---

## 2. The Problem

### For Luxury Brands
- E-commerce grids destroy the experience luxury brands spend decades building in physical retail
- Product photography cannot communicate material, weight, or spatial presence
- Digital channels drive transactions but erode brand perception
- Physical flagship stores reach thousands; digital channels reach millions but feel cheap
- No existing platform bridges the gap between physical boutique experience and digital reach

### For End Customers
- Luxury online shopping feels identical to buying a t-shirt on a fast fashion site
- Zoom on a flat image does not communicate craftsmanship
- Mouse and trackpad navigation is mechanical — it removes the body from the experience
- No sense of presence, curation, or deliberate pace

### For the Market
- Spatial commerce is emerging but fragmented — most solutions are VR-first (headset required), technically heavy, or built for gaming aesthetics
- No platform has solved browser-native, gesture-driven, luxury-grade spatial commerce

---

## 3. The Solution

A multi-tenant spatial commerce platform where:

1. **Brands** configure and lease a virtual space — define layout, products, lighting mood, and product content
2. **Customers** visit the space in a standard browser, grant webcam access, and navigate with hand gestures
3. **Atelier** renders the space, runs gesture tracking on-device, and delivers the experience
4. **Provnak** monetises through space lease fees and brand analytics intelligence

---

## 4. Users

### User Type 1 — End Customer (Brand's Customer)
The person who visits a brand's Atelier space. They arrive via the brand's own marketing (link, QR, embed). They do not have an Atelier account. They are anonymous by default.

**What they need:**
- Immediate orientation — understand they can use their hands within 10 seconds
- Smooth, lag-free navigation
- Product detail on demand — not pushed at them
- Privacy confidence — visible signal that camera is local only
- A path to purchase (link out to brand's own checkout — Atelier does not own the transaction)

### User Type 2 — Brand Admin
The person at the luxury brand (digital, marketing, or e-commerce team) who manages their Atelier space.

**What they need:**
- Upload and position 3D product assets
- Configure space mood, layout, product cards
- View analytics — which products get attention, dwell time, zoom depth
- Publish / unpublish spaces
- Manage multiple spaces (e.g. seasonal collections)

### User Type 3 — Provnak Ops
Internal team managing the platform.

**What they need:**
- Provision new brand accounts
- Monitor platform health and performance
- Review asset quality before spaces go live
- Manage billing and lease agreements

---

## 5. Product Scope

### In Scope — Phase 1 (First Brand Live)
- Gesture-driven 3D space navigation (pan, zoom, select)
- On-device MediaPipe hand + face tracking
- Three.js WebGL renderer with PBR materials
- GLB asset loading with progressive LOD
- Three-layer product detail cards (initial → detail → deep)
- Space configuration via JSON (brand-managed)
- space-api and asset-service Go backend
- Cloudflare CDN + R2 asset delivery
- Anonymous session — no customer login required
- Privacy consent banner (camera, local processing)
- Link-out to brand's own checkout

### In Scope — Phase 2 (Analytics Product)
- Dwell time tracking per product
- Zoom depth signals
- Card layer engagement tracking
- Brand analytics dashboard
- event-ingress service + TimescaleDB

### In Scope — Phase 3 (Platform Scale)
- Brand self-serve onboarding portal
- Multiple spaces per brand (seasonal collections)
- Multi-region infrastructure
- Real-time brand analytics (WebSocket)
- Mobile gesture support

### Out of Scope (All Phases)
- Atelier-owned checkout or payment processing
- AR/VR headset support
- AI product recommendations (post Phase 3)
- Multi-user shared spaces (future)
- Social or sharing features

---

## 6. Success Metrics

### Phase 1
- First brand space live and accessible via public URL
- Session completion rate > 60% (customer stays > 2 minutes)
- Gesture recognition accuracy > 95% on standard laptop webcam
- Space load time < 3 seconds on 10Mbps connection (progressive LOD)
- Zero incidents of camera data leaving the browser (verifiable via network inspector)

### Phase 2
- Brand dashboard showing dwell time per product
- Analytics query response < 500ms for 30-day aggregations
- 3+ brands live on platform

### Phase 3
- Brand self-onboards without Provnak ops involvement
- Platform handles 1,000 concurrent sessions without degradation

---

## 7. Constraints

- **Privacy non-negotiable:** Camera feed processed on-device only. MediaPipe runs in the browser. No video stream to server, ever.
- **Browser-native only:** No app download, no plugin, no headset. Works in Chrome, Firefox, Safari on desktop.
- **Luxury aesthetic standard:** Every visual decision — card typography, fade timing, spatial composition — must pass a luxury brand design review.
- **Multi-tenant isolation:** Brand A's products, assets, and analytics are never accessible to Brand B. Row-level security in Postgres, separate R2 prefixes.
- **GDPR compliance:** Session analytics are opt-in per space, declared in space config, disclosed to customers in consent banner.

---

## 8. Open Questions

- [ ] Does Atelier embed inside brand's existing website (iframe) or operate as a standalone URL per space?
- [ ] Who owns the customer's purchase journey — does Atelier capture an intent signal before linking out, or hand off immediately?
- [ ] What is the pilot pricing model — fixed monthly lease, usage-based, or revenue share?
- [ ] Does Phase 1 require a brand admin portal, or does Provnak ops configure spaces manually?
- [ ] What is the minimum viable space — one room, one product category, or full collection?
