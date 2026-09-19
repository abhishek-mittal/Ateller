---
name: privacy-security
description: Load alongside any other agent when the work touches camera data, auth, JWT handling, multi-tenant isolation, GDPR consent, or API security. Cross-cutting — always load for these concerns.
---

# Atelier — Agent Skill: Privacy & Security

> Load this skill for ANY work that touches camera data, auth, multi-tenancy, or user data.
> This is a cross-cutting skill — load it alongside any other skill when security implications exist.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot

---

## The Non-Negotiables (never violate these)

### 1. Camera data never leaves the browser
MediaPipe runs entirely in the browser. No video stream, no landmark data, no gesture coordinates are transmitted to any server. Ever. This is not a preference — it is the product's core privacy promise to luxury brand customers.

Code review checklist for anything touching MediaPipe or gesture engine:
- [ ] No WebSocket sending landmark arrays
- [ ] No fetch/XHR with gesture coordinates as payload
- [ ] No canvas.toBlob() or video.captureStream() calls
- [ ] Only analytics events (dwell, zoom, card_layer) reach the server — never raw positions

### 2. Brand data is strictly isolated
Brand A cannot access Brand B's spaces, products, assets, or analytics. Enforced at four layers:

| Layer | Mechanism |
|---|---|
| Database | Row-level security on all brand-owned tables |
| Application | brand_id filter on every query |
| Storage (R2) | Key prefix `brands/{brandId}/` — never cross-prefix access |
| Cache (Valkey) | Key namespace `brand:{brandId}:` — always |

If you write a function that queries or accesses brand-owned data, it must take `brandID` as a parameter and use it in every data access call.

### 3. JWT scope is enforced
Brand admin JWTs contain a `brand_id` claim. Every brand-api handler extracts this claim and uses it to scope all operations. A JWT for brand A cannot be used to access brand B's resources.

```go
// Middleware that extracts and validates brand identity
func BrandAuthMiddleware(jwtSecret string) fiber.Handler {
    return func(c *fiber.Ctx) error {
        token := extractBearerToken(c)
        claims, err := validateJWT(token, jwtSecret)
        if err != nil {
            return fiber.ErrUnauthorized
        }

        // Store brand_id in context — handlers must use this, never trust request params
        c.Locals("brand_id", claims.BrandID)

        // Set for Postgres RLS
        c.Locals("pg_brand_id", claims.BrandID)

        return c.Next()
    }
}
```

---

## Authentication

### Brand admin auth (brand-api)
- JWT, HS256, 1-hour access token + 7-day refresh token
- Passwords: bcrypt cost 12
- Failed login: rate limited to 5 attempts per 15 minutes per IP (Valkey counter)
- Refresh tokens stored in Valkey — can be revoked immediately

### Customer session (anonymous)
- Customers do not authenticate — they are anonymous
- A session token is issued by space-api when a space loads (signed, not stored in DB)
- Session token used to sign event-ingress payloads — prevents spoofed analytics
- Session token TTL: 30 minutes (auto-renewed on activity)

---

## GDPR Requirements

### Consent
Before any analytics are collected, the space must display a consent banner. Analytics only begin if:
1. Customer clicks "Enable camera" (camera consent)
2. Brand has `analytics.enabled: true` in space config

If the customer chooses "Browse without gestures", no analytics events are sent and no session token is issued.

### Data minimisation
Analytics events contain:
- session_id (random UUID — not linked to any PII)
- space_id, brand_id, product_id
- event type and numeric value (duration, depth)
- timestamp

Analytics events never contain:
- IP address
- Browser fingerprint
- Any identifier that could re-identify the customer
- Gesture coordinates or camera data

### Data retention
TimescaleDB raw events: 90 days (configurable per brand plan)
Continuous aggregates (daily summaries): 2 years
Session tokens: 30 minutes

---

## API Security

### Input validation (all endpoints)
Every request body is validated before any business logic runs. Use Fiber's built-in validator:

```go
type CreateSpaceRequest struct {
    Slug string `json:"slug" validate:"required,alphanum,min=3,max=50"`
    Name string `json:"name" validate:"required,min=1,max=200"`
    Mood string `json:"mood" validate:"required,oneof=evening-boutique daylight-atelier gallery-white night-vault"`
}
```

Reject and return 400 with field-level errors before touching the database.

### CORS
Locked per brand — only the brand's own domain(s) and Atelier's own domains can make cross-origin requests to space-api:

```go
app.Use(cors.New(cors.Config{
    AllowOriginsFunc: func(origin string) bool {
        return isAllowedOrigin(origin) // checks DB for brand's registered domains
    },
    AllowMethods: "GET,POST,PUT,DELETE",
    AllowHeaders: "Authorization,Content-Type",
}))
```

### Rate limiting (Cloudflare + application layer)

| Endpoint | Limit | Window |
|---|---|---|
| POST /assets/upload | 10 requests | per hour per brand |
| POST /auth/login | 5 requests | per 15 min per IP |
| POST /events/batch | 60 requests | per minute per session |
| GET /spaces/:id | 1000 requests | per minute per IP |

### SQL injection prevention
pgx parameterised queries only. Never construct SQL strings with user input. Never use `fmt.Sprintf` to build queries.

---

## Security Checklist (run before any PR)

- [ ] No camera data transmitted to server
- [ ] No landmark or gesture coordinates in any API payload
- [ ] All brand-owned DB queries filtered by brand_id
- [ ] All R2 keys prefixed with `brands/{brandId}/`
- [ ] All Valkey keys namespaced with `brand:{brandId}:`
- [ ] JWT brand_id claim used to scope all operations — never trust URL params for brand identity
- [ ] Input validation on all request bodies
- [ ] No raw SQL string construction — parameterised queries only
- [ ] Secrets loaded from environment variables — none hardcoded
- [ ] No PII in analytics events
- [ ] CORS restricted to registered brand domains

---

## What You Never Do

- Never log request bodies that might contain auth credentials
- Never return stack traces to the client — log server-side, return generic error messages
- Never trust brand_id from the request body or URL params — only from validated JWT claims
- Never store session data that could identify an anonymous customer
- Never bypass the consent check for analytics
- Never serve R2 assets without presigned URLs — no public bucket access
