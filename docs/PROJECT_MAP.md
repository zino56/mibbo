# Mibbo Project Map

Read-only audit of `C:\Users\leno\Mibbo\Mibbo\`. Every claim is tagged `VERIFIED`, `UNVERIFIED`, or `NOT FOUND`.

---

## 1. Repo Layout
| Path | Role | Status |
|---|---|---|
| `backend/` (`backend/app/`) | Legacy FastAPI prototype streaming to Hermes (`backend/app/main.py:35-127`) | **Legacy** `VERIFIED` |
| `docs/` | Project documentation (`docs/REFERENCES.md:1-22`) | Product `VERIFIED` |
| `frontend/` (`demo/`, `packages/`, `src/`) | Legacy UI package copy & Vite 6 demo (`frontend/demo/package.json:1-30`) | **Legacy** `VERIFIED` |
| `web/` (`apps/`, `packages/`) | Real product monorepo (`web/package.json:1-12`) | **Product** `VERIFIED` |
| `web/apps/api/` | Hono + oRPC + Better Auth + PostgreSQL API (`web/apps/api/package.json:1-32`) | **Product** `VERIFIED` |
| `web/apps/web/` | React 19 + Vite 8 + Lingui dashboard (`web/apps/web/package.json:1-56`) | **Product** `VERIFIED` |
| `web/packages/*` | Shared `contracts`, `core`, `i18n`, `logging`, `page-kit`, `chat-ui`, `ui-tokens`, `ui-web` (`docs/REFERENCES.md:17`) | **Product** `VERIFIED` |

---

## 2. Stack & Versions
- **Runtime / Pkg Mgr:** Node `v24.11.0`, pnpm `10.33.2` (`VERIFIED` via `node -v`, `pnpm -v`).
- **Frontend (`web/apps/web/package.json`):** React `19.3.1` (`:40`), Vite `8.3.5` (`:44`), `@vitejs/plugin-react` `6.2.1` (`:37`), `@rolldown/plugin-babel` `0.2.4` (`:32`), Tailwind CSS `4.3.5` (`:35,43`), Lingui `6.12.0` (`:15-20,48`), React Router `7.18.5` (`:42`), TanStack Query `5.107.1` (`:36`), TypeScript `^5.8.3` (`:54`) `VERIFIED`.
- **API (`web/apps/api/package.json`):** Hono `4.13.17` (`:20`), `@hono/node-server` `2.1.6` (`:14`), oRPC `1.16.2` (`:17-18`), Better Auth `1.7.28` (`:19`), `pg` `8.23.1` (`:21`), Zod `4.6.7` (`:23`), `tsx` `4.23.15` (`:22`), TypeScript `^5.8.3` (`:28`), Vitest `5.1.0` (`:29`) `VERIFIED`.
- **Workspace pkg tests:** `vitest` `5.1.0` & `typescript` `7.0.2` (`web/packages/i18n/package.json:39-40`) `VERIFIED`.
- **Legacy (`backend/requirements.txt`):** `fastapi>=0.115`, `uvicorn[standard]>=0.30`, `httpx>=0.27`, `pydantic-settings>=2.4` (`:1-4`) `VERIFIED`.

---

## 3. How to Run Locally
- **Install deps:** `cd web && pnpm install` (`UNVERIFIED` — not run).
- **Create dev DB:** Create `mibbo` DB owned by `mibbo_owner` (`web/apps/api/.env.example:8-10`) (`UNVERIFIED`).
- **Migrate & set role password:** Set `MIGRATION_DATABASE_URL`, `DATABASE_URL`, `MIBBO_APP_DB_PASSWORD`, then run `pnpm --filter @mibbo/api db:migrate` (`web/apps/api/package.json:11`) and `pnpm --filter @mibbo/api db:setup-role` (`web/apps/api/package.json:12`) (`UNVERIFIED`).
- **Start API:** `pnpm --filter @mibbo/api dev` (`web/apps/api/package.json:7`, binds `127.0.0.1:3001` per `web/apps/api/src/index.ts:13-17`, `env.ts:33`) (`UNVERIFIED`).
- **Start Web:** `pnpm --filter @mibbo/web dev` (`web/package.json:7`) (`UNVERIFIED`).
- **Typecheck & Tests:** `pnpm --filter @mibbo/api check` and `pnpm --filter @mibbo/api test` (`web/apps/api/package.json:9-10`) — **FAILED when run** (`VERIFIED`: `typescript/bin/tsc` and `vitest/vitest.mjs` missing in `web/apps/api/node_modules/` because devDependencies are not installed).

---

## 4. What Works Today vs. Stubbed (`web/apps/web`)
- **No `offlineRpcCall` or offline RPC mock exists** (`VERIFIED` across `web/apps/web/src/`). All RPC calls hit `/rpc` with `credentials: "include"` and `x-mibbo-tenant-id` (`web/apps/web/src/lib/query/rpc.ts:84-116,178`).
- **Real API:** Better Auth `/api/auth/*` (`web/apps/web/src/lib/auth/auth.ts:5-15`), `/api/auth/capabilities` (`auth-capabilities.ts:37`), and `spaces.*` / `organizations.*` / `me` / `bootstrap` (`web/apps/api/src/router.ts:86-210`) `VERIFIED`.
- **Auth client stubs (`web/apps/web/src/lib/auth/auth.ts:17-40`):** `emailOtp.sendVerificationOtp`, `passkey.{addPasskey,deletePasskey,listUserPasskeys,updatePasskey}`, and `organization.{list,setActive}` return `404 Feature is disabled in Mibbo MVP` or empty lists `VERIFIED`.
- **API-side oRPC stubs (`web/apps/api/src/router.ts:211-297`):** `billing.status`, `aiConsent.status`, `bots.list`, `bots.listArchived`, `groups.list`, `groups.listArchived`, `routines.list`, `skills.list`, `connections.list`, `connections.catalog`, `models.list`, `threads.subscribe` (empty async generator) `VERIFIED`.

---

## 5. Backend Map (`web/apps/api`)
- **Middleware order (`web/apps/api/src/app.ts:38-60`):** `onError(handleHttpError)` -> `clientIpMiddleware(trustedProxies)` -> `cors(webOrigin|betterAuthUrl, credentials:true, headers:[Content-Type,Authorization,x-mibbo-tenant-id])` -> `Cache-Control: no-store` on `/api/auth/*` and `/rpc/*` `VERIFIED`.
- **HTTP routes (`web/apps/api/src/app.ts:62-141`):** `GET /health`, `GET /ready` (`src/http/health.ts:27-44`), `GET /api/auth/capabilities`, `GET|POST /api/auth/*`, `GET|POST /api/tenants`, `GET /api/tenants/:tenantId/members`, `PATCH /api/tenants/:tenantId`, `ALL /rpc/*` (with `crossSiteCookieRequest` CSRF check, `src/http/rpc-route.ts:55-63`) `VERIFIED`.
- **oRPC procedures implemented (`web/apps/api/src/router.ts:86-297`):** Real PG/RLS: `health`, `me`, `bootstrap`, `spaces.{list,create,rename}`, `spaces.members.list`, `organizations.{list,create,rename}`. Stubs: see §4 `VERIFIED`.
- **Auth config (`web/apps/api/src/auth/index.ts:29-115`):** `emailAndPassword` enabled; `emailVerification` sends on signup/signin (`requireEmailVerification` defaults `false`, `src/env.ts:40`); DB `rateLimit` enabled in prod or `AUTH_RATE_LIMIT_ENABLED=true` (`src/env.ts:41-43`); HIBP `breachedPasswordCheck` enabled in prod (`src/auth/index.ts:33,91`). **Sign-up is OPEN by default** (`packages/core/src/account/signup-policy.ts:37-41`, `src/app.ts:66`) `VERIFIED`.
- **Error handling (`web/apps/api/src/http/rpc-errors.ts:10-35`):** `ClientError` -> mapped HTTP status; `HTTPException` -> its response; unknown errors log `error.message` only and return `500 Internal server error` `VERIFIED`.

---

## 6. Database (`web/apps/api/src/db/`)
- **Migrations & Tables (`VERIFIED`):**
  - `001_better_auth.sql`: `user` (`:3-11`), `session` (`:13-22`), `account` (`:24-38`), `verification` (`:40-47`), `rateLimit` (`:49-54`) — **no RLS**.
  - `002_tenants_and_rls.sql`: `tenants` (`:3-10`), `tenant_members` (`:12-19`) — **RLS `ENABLE` + `FORCE`** (`:37-41`).
  - `migrate.ts`: `_mibbo_migrations` (`:13-18`) — **no RLS**.
- **Roles & Context (`VERIFIED`):** `mibbo_app` (`LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`, `002_tenants_and_rls.sql:25-34`); `mibbo_create_tenant(p_name, p_slug)` `SECURITY DEFINER` (`:93-128`). `src/db/rls.ts:14-64` wraps queries in `BEGIN`/`COMMIT` and calls `set_config('app.user_id', $1, true)` and `set_config('app.tenant_id', $1, true)`. Policies fail closed when unset (`002_tenants_and_rls.sql:43-89`).
- **Schema vs. Target Design (`VERIFIED`):** Present (`2/12`): `tenants`, `tenant_members`. Missing (`10/12`): `employees`, `integrations`, `conversations`, `messages`, `tasks`, `task_events`, `approvals`, `outbound_actions`, `usage_events`, `employee_runtimes`.

---

## 7. Dashboard Needs (`web/apps/web`)
Total distinct endpoints called across startup, login, roster, and chat: **27** (2 direct `/api` + 25 oRPC) `VERIFIED`:
- **Startup / Auth (5):** `/api/auth/get-session` (`App.tsx:176`), `fetch("/api/auth/capabilities")` (`auth-capabilities.ts:37`), `rpc.bootstrap` (`bootstrap.ts:46`), `rpc.analytics.screen` (`App.tsx:197`), conditional `rpc.billing.status` (`SubscriptionGate.tsx:96`).
- **After Login / Shell (6):** `rpc.me` (`Shell.tsx:158`), `rpc.agentSkills.list` (`use-shell-status.ts:12`), `rpc.messaging.status` (`:16`), `rpc.voice.status` (`:20`), `rpc.notifications.subscribe` (`use-browser-notifications.ts:148`), `rpc.preferences.update` (`Shell.tsx:213`).
- **Bot List / Roster (5):** `rpc.spaces.list` (`use-space-roster.ts:165`), `rpc.bots.listArchived` (`:166`), `rpc.groups.listArchived` (`:167`), `rpc.bots.reorder` (`:249`), `rpc.bots.update` / `rpc.groups.update` (`:574-575`).
- **Chat Screen (11):** `rpc.threads.{get,head,subscribe,messages,send,sendWithRoutines,stop,markRead}`, `rpc.routines.list`, `rpc.skills.list`, `rpc.connections.{catalog,list}`, `rpc.models.{credentials,list}`, `rpc.artifacts.create` (`use-thread-sync.ts`, `use-composer-actions.ts`, `use-composer-mentions.ts`, `composer-model-picker.tsx`, `use-chat-read.ts`).
- **Minimum for V1:**
  - Open dashboard: `/api/auth/get-session`, `/api/auth/capabilities` (`billing: false`), `rpc.bootstrap` (or `rpc.me` + `rpc.spaces.list`).
  - Employee list: `rpc.bootstrap` + `rpc.spaces.list`.
  - Send & stream chat: `rpc.threads.{get,head,send,subscribe,stop}`.
- **Expected UI Shapes:** `OrganizationListSchema` (`packages/contracts/src/spaces/organization.ts:43-59`), `SpaceNavigationSchema` (`space.ts:111-128`), `SpaceBotSchema` (`space.ts:14-33`: `id, spaceId, name, title, color, avatarSet, notifyOnFinish, pinned, sectionId, unread, snoozedUntil, parentBotId, preview, status, threadStatus, runErrorId, updatedAt`).

---

## 8. Chat Today
- **Current Web Path (`VERIFIED`):** `ChatComposerArea` (`pages/shell/composer/chat-composer-area.tsx:15,88-100`) -> `useComposerActions` (`use-composer-actions.ts:420-615`, optimistic pending send, `rpc.artifacts.create`, `rpc.threads.send`, `applyThreadSendReceipt`) -> `RPCLink` POST `/rpc/threads/send` (`lib/query/rpc.ts:84-116`). Live stream via `useThreadSync` -> `runThreadSubscription` -> `rpc.threads.subscribe` (`use-thread-sync.ts:408-433`, currently empty async generator on API `router.ts:292-297`) -> `applyThreadEvent` -> `Transcript` (`transcript.tsx:80`).
- **Legacy FastAPI Stream (`backend/app/main.py:35-127`, `VERIFIED`):** Uses `httpx.Timeout(connect=10, read=None, write=30, pool=10)`, `POST {HERMES_BASE_URL}/chat/completions` (`stream: true`, `Authorization: Bearer {HERMES_API_KEY}`), opens stream *before* returning `StreamingResponse` (502 on pre-stream failure without logging key/body), parses `data:` lines until `[DONE]`, extracts `choices[0].delta.content`, emits `data: {"delta": "..."}\n\n` with `X-Accel-Buffering: no`.

---

## 9. Hermes Connection Plan
*(Hermes facts from `documentation/facts-hermes-api-surface.md`; port `9119` and `v0.23.6` are `UNVERIFIED` in that file.)*
- **Server-side Mapping & Registry:** Add `employees` + `employee_runtimes` + `conversations` + `messages` migration (all with `ENABLE`/`FORCE` RLS). Each `employees` row maps `(tenant_id, employee_id)` -> `hermes_profile` (never exposed to browser).
- **`HermesRuntime` Interface (`web/apps/api/src/hermes/runtime.ts`):** `health()`, `streamChat({ profile, messages, sessionId, signal })`, `stop({ profile, runId })`.
- **Key Storage:** `HERMES_API_KEY` in API process env only (read via `loadEnv()`, never in DB or browser); `Bearer` header sent only from `web/apps/api` to `http://127.0.0.1:8642/p/{profile}/...` (`api_server.py:3932-3934`).
- **Route Allowlist (Verified in `facts-hermes-api-surface.md`):** `GET /health` (`:1549`), `POST /p/{profile}/v1/chat/completions` (`:1567` SSE) or `POST /p/{profile}/api/sessions/{id}/chat/stream` (`:1565`), `POST /p/{profile}/v1/runs/{run_id}/stop` (`api_server_runs.py:319`).
- **Files to Create/Change:** `003_employees_chat.sql`, `src/hermes/runtime.ts`, `src/routes/threads.ts` (`threads.get|head|send|subscribe|stop`), `src/router.ts`.
- **Options:**
  - *Option A (Recommended):* `POST /p/{profile}/v1/chat/completions` (stateless SSE, Mibbo owns `conversations`/`messages` in PG with RLS). **Effort:** Low (2-3d). **Risk:** No native Hermes background run stop unless paired with `/v1/runs`.
  - *Option B:* `/p/{profile}/api/sessions/{id}/chat/stream` + `/v1/runs/{id}/stop` (`api_server.py:1565`, `api_server_runs.py:313-319`). **Effort:** Medium (4-5d). **Risk:** Dual state sync between Hermes SQLite sessions and Mibbo PG.

---

## 10. Employee Creation
- **Today (`VERIFIED`):** `CreateBotDialog` (`pages/shell/bots/create-bot-dialog.tsx:36-130`) collects `name` + `look` (`BotLookPicker`), calls `client.bots.create({ ...input, notifyOnFinish: true })` (`Shell.tsx:599-606`), navigates to `/app/${bot.id}`. **Currently `NOT FOUND` on API** (`bots.create` is not implemented in `web/apps/api/src/router.ts`).
- **Provisioner Needed (via Hermes Dashboard API `facts-hermes-api-surface.md`):**
  1. `POST /api/profiles` (`web_routers/profiles.py:765`) -> create isolated profile.
  2. `PUT /api/profiles/{name}/soul` (`:942`) -> write `SOUL.md`.
  3. `PUT /api/profiles/{name}/model` (`:978`) -> set model.
  4. `POST /api/skills` / `PUT /api/skills/content` (`web_routers/skills.py:474,489`) -> install skills *(note: no HTTP `DELETE` for local skills, `:549`)*.
  5. `PUT /api/tools/toolsets/{name}` (`web_routers/tools.py:274`) -> disable dangerous toolsets (shell/terminal, file, browser/computer-use).
  6. **Missing:** Server-side `employees` DB table, `bots.create` oRPC handler, Hermes dashboard auth token/session handling (`web_server.py:463-483`), and rollback on partial provisioning failure.

---

## 11. Features to Hide or Return 404 in V1
- **Page-kit / Pages / Reviews:** `/p/:slugToken`, `/page/:pageId`, `/review/:pageId?` (`web/apps/web/src/App.tsx:284-318`), `PagesProvider`/`PageViewHost` (`Shell.tsx:17,21,190`).
- **Admin:** `/admin`, `/admin/plugins`, `/admin/defaults`, `/admin/access` (`App.tsx:382-395,429-444`).
- **Billing / Paywall:** `SubscriptionGate` (`App.tsx:448`), `/redeem/:code?` (`:416-428`), `BillingSettingsPanel`, `UsageSettingsPanel`, `PaymentWalletSettingsPanel` (`pages/settings/settings-nav.ts:57-66,93-94`).
- **Voice / Calls:** `CallLayout` (`App.tsx:468,473`), `CallCard`/`IncomingCall` (`Shell.tsx:13-14`), `VoiceSettingsOverlay` (`settings-nav.ts:74-78`), `/api/voice/{transcribe,speak}`.
- **Computers / Sandboxes / Misc:** `ComputerOverlay`/`HostComputerPrompt` (`Shell.tsx:48-51`), `/app/board` (`App.tsx:467-471`), `/app/artifacts/:artifactId?` (`:475`), `/bot-mcp-consent` (`:320`), `/mcp-oauth-callback` (`:333`), `/slack-install-callback` (`:360`), `/integrations/*` (`:157,373`), `/join/:invitationId` (`:397`), `/invite/:token` (`:407`).

---

## 12. Security Review
- **Tenant Isolation Tests (`web/apps/api/src/security.test.ts:1-491`, `VERIFIED`):** All 14 required checks exist (`register`, `login`, `logout`, invalid session, expired session, rate limit, email verify/reset, tenant create, owner membership, cross-tenant isolation, spoofed `x-mibbo-tenant-id` + CSRF `403`, no-context fails closed, `mibbo_app` cannot bypass RLS, no secrets in email logs). Gap: `SIGNUPS_ENABLED=false` & `SIGNUP_ALLOWLIST` not directly tested; `vitest` currently missing in `node_modules`.
- **Hard-coded Secrets (`VERIFIED`):** `0` `mibbo_dev_*` literals remain in tree (removed from `002_tenants_and_rls.sql` and `security.test.ts`; note `5008b6b` git history still has `mibbo_dev_app_pw`!).
- **CORS / CSRF / Cookies (`VERIFIED`):** Strict origin allowlist + `credentials: true` (`app.ts:40-51`), CSRF origin check on `/rpc/*` (`rpc-route.ts:55-63`), `httpOnly`, `sameSite: "lax"`, `useSecureCookies: isProd` (`auth/index.ts:81-86`).
- **Exposed Risk (`VERIFIED`):** `SIGNUPS_ENABLED` defaults to **open** (`signup-policy.ts:37-41`); `REQUIRE_EMAIL_VERIFICATION` defaults `false` (`env.ts:40`).

---

## 13. Licensing
- **Apache-2.0 Files (`VERIFIED`):** `frontend/{LICENSE,NOTICE,CHANGES.md}`, `web/{LICENSE,NOTICE}`, `web/apps/api/{LICENSE,NOTICE,CHANGES.md}`. Missing `web/CHANGES.md` and `web/apps/api` entry in `docs/REFERENCES.md`.
- **Rakazo References (`VERIFIED`):** `0` visible UI strings, storage keys, or `x-rakazo-*` headers in runtime code. Only in `LICENSE`/`NOTICE`/`CHANGES.md` and provenance comments in `web/apps/api/src/{auth,db,http}/*.ts`.
- **Bops References (`VERIFIED`):** `0` matches across the entire repo.

---

## 14. Build & Size Problems (4–8 GB RAM VPS)
1. `web/apps/web/package.json:8` runs `lingui extract-template` on every `build` (`VERIFIED`).
2. `web/apps/web/src/lib/locale/i18n.ts:14-32` statically references all 17 `.po` files (~8.58 MB in `web/packages/i18n/locales/`), compiled by `@lingui/vite-plugin` (`vite.config.ts:14`) (`VERIFIED`).
3. Vite 8 + `@rolldown/plugin-babel` + `@tailwindcss/vite` lacks `NODE_OPTIONS=--max-old-space-size` (only `RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=1` is set in `package.json:8`) (`VERIFIED`).
4. `@mibbo/page-kit` bundles `esbuild` + `sucrase` (`web/packages/page-kit/package.json:22,26`) (`VERIFIED`).

---

## 15. Git Hygiene
- **Root `.gitignore` (`VERIFIED`):** Ignores `research/`, `.env*` (preserving `!.env.example`), `node_modules/`, `dist/`, `build/`, `.venv/`, `__pycache__/`, keys/certs, logs/tmp.
- **Tracked Files:** `1,860` (`VERIFIED`). `0` `node_modules/`, `dist/`, `.env`, `.venv/`, or `research/` files tracked.
- **Uncommitted Changes:** `M web/apps/api/.env.example`, `M web/apps/api/package.json`, `M web/apps/api/src/db/migrations/002_tenants_and_rls.sql`, `M web/apps/api/src/security.test.ts`, `?? web/apps/api/src/db/setup-role.ts` (`VERIFIED`).

---

## 16. Top Risks & Recommended Next 5 Tasks
**Top Risks (Ranked):**
1. **`5008b6b` git history** still contains `mibbo_dev_app_pw` (`002_tenants_and_rls.sql`, `security.test.ts`).
2. **Sign-up open by default** (`SIGNUPS_ENABLED` defaults `true`) before V1 launch.
3. **10/12 core DB tables & chat/bot RPCs missing** (`employees`, `conversations`, `messages`, `threads.*`, `bots.create`).
4. **`web/apps/api` devDependencies missing** (`tsc` & `vitest` fail until `pnpm install` runs).
5. **VPS OOM risk on `vite build`** from 17 Lingui locales + `lingui extract-template` + `page-kit` (`esbuild`).

**Next 5 Tasks (in order):**
1. **Clean git history & commit current DB password fix** — Done when `git log --all -S mibbo_dev_` returns 0 matches.
2. **Install devDependencies & run `@mibbo/api` check + tests** — Done when `pnpm --filter @mibbo/api check` and `test` exit `0`.
3. **Lock down `SIGNUPS_ENABLED` default to `false` + add test** — Done when uninvited signup returns `403` in `security.test.ts`.
4. **Add `003_employees_chat.sql` (with `FORCE` RLS) + `HermesRuntime` (`v1/chat/completions`)** — Done when `rpc.threads.send` + `subscribe` streams real Hermes replies in UI.
5. **Implement `bots.create` -> Hermes `/api/profiles` provisioner & strip V1-hidden routes/locales** — Done when creating an employee provisions a locked-down profile and `vite build` succeeds under 4 GB RAM.

---

## 17. Questions for the Owner
1. Should we force-push/recreate `origin/main` with a clean single commit so `mibbo_dev_app_pw` is scrubbed from `5008b6b`?
2. For V1 chat, do you want **Option A** (stateless `/v1/chat/completions`, PG-owned history) or **Option B** (Hermes `/api/sessions` + `/v1/runs`)?
3. Should `SIGNUPS_ENABLED` default to `false` (invite/allowlist only) for V1?
4. Which locales (out of the 17 `.po` files) are required for V1?

---

## How a new agent should start
1. Read this file (`docs/PROJECT_MAP.md`) and `documentation/facts-hermes-api-surface.md` before touching code.
2. Never read `.env` files or print secrets; use `.env.example` for variable names only.
3. Run `pnpm --filter @mibbo/api check` and `pnpm --filter @mibbo/api test` (in `web/`) after any API/DB change.
4. Keep all tenant tables protected by `ENABLE` + `FORCE ROW LEVEL SECURITY` using `withTenantTransaction` (`src/db/rls.ts`).
5. Preserve `LICENSE`, `NOTICE`, and `CHANGES.md` files for all Apache-2.0 Rakazo-derived packages.

