# Changes & Rakazo Reuse Attribution (`@mibbo/api`)

This package selectively reuses and adapts source files from `research/rakazo` (commit `faa9827c8301b63d99fcfbdb45b8acf547ca8611`, Apache License 2.0).
Original `LICENSE` and `NOTICE` files are preserved alongside this file.

## Reused / Adapted Files

1. `research/rakazo/packages/auth/src/index.ts` -> `src/auth/index.ts` (Adapted)
   - Trimmed to email/password, email verification, password reset, DB-backed rate limiting, signup policy, and HTTP-only cookies.
   - Removed Passkeys, SCIM, MCP OAuth, API keys, Apple/Google/OIDC social login, and Rakazo branding (`x-rakazo-client-ip` -> `x-mibbo-client-ip`).
2. `research/rakazo/packages/auth/src/breached-password.ts` -> `src/auth/breached-password.ts` (Adapted)
   - Retained HIBP k-anonymity check; replaced `@rakazo/core` import with `@mibbo/core`.
3. `research/rakazo/apps/api/src/auth/request-session.ts` -> `src/auth/request-session.ts` (Adapted)
   - Replaced Prisma `requireMembership` with `pg` + `verifyTenantMembership` using canonical `x-mibbo-tenant-id` header.
4. `research/rakazo/apps/api/src/http/client-ip.ts` & `socket-peer.ts` -> `src/http/client-ip.ts` (Adapted)
   - Replaced `@rakazo/auth` / `@rakazo/db` imports with local `CLIENT_IP_HEADER` (`x-mibbo-client-ip`).
5. `research/rakazo/apps/api/src/http/health.ts` -> `src/http/health.ts` (Adapted)
   - Replaced Prisma probe with `pg` `probeDatabase(pool)` (`SET LOCAL statement_timeout = 1500; SELECT 1`).
6. `research/rakazo/apps/api/src/client-error-status.ts` -> `src/http/client-error-status.ts` (Direct reuse, import changed to `@mibbo/core`).
7. `research/rakazo/apps/api/src/rpc-errors.ts` -> `src/http/rpc-errors.ts` (Adapted)
   - Simplified to `HTTPException`, `ClientError`, and `ORPCError` mapping.
8. `research/rakazo/apps/api/src/http/rpc-route.ts` -> `src/http/rpc-route.ts` (Adapted)
   - Preserved `RPCHandler` + `crossSiteCookieRequest` CSRF check; removed Rakazo native scheme & logging deps.
9. `research/rakazo/packages/db/src/database/row-security.ts` & `client.ts` -> `src/db/rls.ts` & `src/db/pool.ts` (Adapted)
   - Replaced Prisma + session-level `set_config(..., false)` with strict transaction-local `BEGIN ... SET LOCAL (set_config(..., true)) ... COMMIT` on `pg` `PoolClient`.

