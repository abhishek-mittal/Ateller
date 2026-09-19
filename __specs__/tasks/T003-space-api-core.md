# T003 — space-api Core Endpoints

**Depends on:** T001, T002  
**Agent skills:** `.claude/agents/go-services.md` + `.claude/agents/database.md`  
**Service spec:** `__specs__/services/space-api.md`

---

## What to build

Implement the two core endpoints of space-api: `GET /spaces/:spaceId` (the main renderer endpoint) and `POST /spaces/:spaceId/session` (anonymous session token issuance). These are the endpoints the Three.js renderer calls.

---

## GET /spaces/:spaceId

1. Parse `spaceId` from path
2. Check Valkey for cached config: key `brand:{brandId}:space:{spaceId}:config`
   - Cache hit: return immediately
   - Cache miss: continue to DB
3. Query `spaces` table: `SELECT id, brand_id, config FROM spaces WHERE id = @space_id AND status = 'published'`
4. If not found: return 404
5. Query products for the space: `SELECT id, slug, name, config FROM products WHERE space_id = @space_id AND status = 'active'`
6. Merge space config + products into the response shape (see `docs/03-experience/SPACE-SCHEMA.md`)
7. Write result to Valkey with 5-minute TTL
8. Return 200 with merged config

**Tracing:** `otel.Tracer("space-api").Start(ctx, "GetSpace")` — span must include `space_id` attribute.  
**Logging:** Log cache hit/miss at debug level. Log DB errors at error level.

---

## POST /spaces/:spaceId/session

1. Verify space exists and is published (same DB check as above, can be lighter — just existence check)
2. Check rate limit: Valkey key `rate:session:{ip}`, max 20/min
3. Generate `sessionId` (UUID)
4. Sign JWT with claims: `{ session_id, space_id, brand_id, iat, exp: +1800s }`
5. Store in Valkey: `session:{sessionId}:token` TTL 30 minutes
6. Return `{ sessionToken, expiresIn: 1800 }`

JWT secret from `SESSION_JWT_SECRET` env var.

---

## Store layer

Create `/internal/store/space_store.go` with:
- `GetPublishedSpace(ctx, spaceId) (*Space, error)`
- `GetSpaceProducts(ctx, spaceId) ([]*Product, error)`

All queries use pgx named parameters. No positional `$1`.

---

## Acceptance criteria

- `GET /spaces/{valid-published-id}` returns full config JSON including products
- `GET /spaces/{draft-id}` returns 404
- Second call to same space returns cached result (add a log line to verify)
- `POST /spaces/{id}/session` returns signed JWT
- JWT can be decoded and contains correct `space_id` and `brand_id` claims
- Rate limiting blocks the 21st session request per minute from same IP
