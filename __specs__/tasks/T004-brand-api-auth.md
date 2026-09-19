# T004 — brand-api Auth

**Depends on:** T001, T002  
**Agent skills:** `.claude/agents/go-services.md` + `.claude/agents/privacy-security.md`  
**Service spec:** `__specs__/services/brand-api.md`

---

## What to build

Implement brand admin authentication: login, token refresh, logout. This is the foundation all other brand-api routes depend on.

---

## POST /auth/login

1. Parse request body: `{ email, password }`
2. Check rate limit: Valkey key `rate:login:{ip}`, max 5 per 15 minutes. Return 429 if exceeded.
3. Query `brand_users` by email. If not found: increment rate limit counter, return 401 `{ "error": "invalid credentials" }` (same message — no email enumeration)
4. Compare password with bcrypt hash (cost 12). If mismatch: same 401 response.
5. On match:
   - Generate `tokenId` (UUID)
   - Sign access token: JWT HS256, claims `{ brand_id, user_id, role, iat, exp: +3600s }`
   - Sign refresh token: JWT HS256, claims `{ brand_id, user_id, token_id: tokenId, iat, exp: +604800s }`
   - Store refresh token existence: Valkey key `brand:{brandId}:session:{tokenId}` = `"1"`, TTL 7 days
   - Update `brand_users.last_login = NOW()`
6. Return `{ accessToken, refreshToken, expiresIn: 3600 }`

---

## POST /auth/refresh

1. Parse `{ refreshToken }`
2. Verify JWT signature and expiry
3. Extract `brand_id` and `token_id` from claims
4. Check Valkey key `brand:{brandId}:session:{tokenId}` exists. If missing: 401 (token was revoked)
5. Issue new access token (same claims, new expiry)
6. Return `{ accessToken, expiresIn: 3600 }`

---

## POST /auth/logout

**Auth middleware required** on this route.

1. Extract `token_id` from refresh token in request body (or from access token claims)
2. Delete Valkey key `brand:{brandId}:session:{tokenId}`
3. Return 204

---

## Auth middleware

Create `/internal/middleware/brand_auth.go`:

```go
func BrandAuth(jwtSecret string) fiber.Handler {
    return func(c *fiber.Ctx) error {
        token := extractBearerToken(c)
        if token == "" { return fiber.ErrUnauthorized }

        claims, err := validateJWT(token, jwtSecret)
        if err != nil { return fiber.ErrUnauthorized }

        c.Locals("brand_id", claims.BrandID)
        c.Locals("user_id", claims.UserID)
        c.Locals("pg_brand_id", claims.BrandID) // for RLS
        return c.Next()
    }
}
```

Apply this middleware to all `/brand/*` routes.

---

## Store layer

Create `/internal/store/auth_store.go`:
- `GetUserByEmail(ctx, email) (*BrandUser, error)`
- `UpdateLastLogin(ctx, userId) error`

---

## Acceptance criteria

- `POST /auth/login` with valid credentials returns access + refresh tokens
- `POST /auth/login` with wrong password returns 401 — same message as wrong email
- 6th login attempt from same IP within 15 minutes returns 429
- `POST /auth/refresh` with valid refresh token returns new access token
- `POST /auth/logout` followed by `POST /auth/refresh` with the same token returns 401
- Decoded access token contains `brand_id`, `user_id`, `role`
