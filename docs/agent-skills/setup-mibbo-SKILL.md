---
name: setup-mibbo
description: Install, configure, run and verify Mibbo on a Linux VPS (InstaBox, Hostinger, any Ubuntu/Debian) next to an existing Hermes Agent so the Mibbo dashboard chat talks to Hermes. Self-contained: needs only this repository. Use when asked to set up, deploy or connect Mibbo to Hermes.
---

# Skill: set up Mibbo next to Hermes (one VPS, V1)

Save as `docs/agent-skills/setup-mibbo/SKILL.md`. Any coding agent can follow it.
Goal: the owner opens the Mibbo dashboard in a browser, signs in, opens the employee "Maya",
sends a message and gets a streamed reply from the Hermes already running on this machine.

## Hard rules

1. Never read, open, print, log or commit any `.env` file, key, token or password.
   Secrets are created and written ONLY by scripts you author. Scripts print only "done".
   (Whatever an agent reads is sent to its model provider.)
2. One step at a time. After each step run its check and show the result.
   Stop at the first failure, show the exact error (no secrets), and do not work around it silently.
3. Do not modify Hermes or `~/.hermes` except where a step says so AND the owner approved it.
4. Never publish a port yourself. Tell the owner the exact command; the owner runs it.
   Only ONE port is ever published: the dashboard. NEVER publish 3001 (API), 5432 (Postgres),
   8642 (Hermes chat server) or 9119 (Hermes dashboard).
5. Do not rebuild or redesign Mibbo. Make the smallest change needed. Do not invent Hermes routes.
6. Say "I could not verify X" instead of guessing. Do not commit or push unless asked.

## Facts about this repository (verify quickly, do not assume)

- Monorepo in `web/` (pnpm workspace, Node 24, pnpm 10). Folders `backend/` and `frontend/` are LEGACY: ignore them.
- API: `web/apps/api` (Hono + oRPC + Better Auth + pg). Dev command `pnpm --filter @mibbo/api dev`,
  binds `127.0.0.1:3001`. Scripts: `db:migrate`, `db:setup-role`, `check`, `test`.
- Dashboard: `web/apps/web` (Vite 8, React 19), port 5174. It calls `/rpc` and `/api/auth` on its OWN origin;
  the Vite dev server proxies `/api` and `/rpc` to `127.0.0.1:3001` (verify in `vite.config.ts`).
- Database: Postgres, database `mibbo`, owner role `mibbo_owner` (runs migrations), restricted runtime role
  `mibbo_app` (NOSUPERUSER, NOBYPASSRLS; migration 002 creates it WITHOUT a password; `db:setup-role` sets it
  from `MIBBO_APP_DB_PASSWORD`). Tenant tables use FORCE row-level security.
- Chat: API calls Hermes at `HERMES_BASE_URL` (must be loopback) with `HERMES_API_KEY`. Optional `HERMES_PROFILE`.
  With `NODE_ENV=development` and no profile, chat uses the existing Hermes profile and an employee "Maya" is
  auto-created on first dashboard load. In any other `NODE_ENV`, chat refuses to start without `HERMES_PROFILE`.
- Hermes (v0.23.6 at last check): chat server `http://127.0.0.1:8642` (`GET /health` is public; other routes need
  `Authorization: Bearer <API_SERVER_KEY>`). Key lives in `~/.hermes/.env` as `API_SERVER_KEY`.
- The build is memory heavy (lingui extract + vite build). Use `NODE_OPTIONS=--max-old-space-size=4096`
  and `RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=1`.
- If a script name or file below does not exist, read the relevant `package.json` and adapt. Do not guess.

## Environment variable NAMES (values never printed)

API (`web/apps/api/.env`, mode 600, git-ignored): `NODE_ENV`, `DATABASE_URL`, `MIGRATION_DATABASE_URL`,
`MIBBO_APP_DB_PASSWORD`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `WEB_ORIGIN`, `SIGNUPS_ENABLED`,
`REQUIRE_EMAIL_VERIFICATION`, `HERMES_BASE_URL`, `HERMES_API_KEY`, `HERMES_PROFILE`.
Dashboard server: `VITE_ALLOWED_HOSTS` (comma-separated host names the dev server may answer to).

## Steps

### 0. Look around (read-only)
Report: OS, user, `$HOME` and which filesystem it is on, RAM (`free -m`), free disk (`df -h`), whether `sudo -n true`
works, whether `docker ps` works, Node and pnpm versions. Install everything under `$HOME`.
Check: if free disk on the install filesystem is under 3 GB, STOP and tell the owner.

### 1. Prerequisites
Node (the version in `package.json` engines or `.nvmrc`) and pnpm, installed at USER level (nvm/fnm and
`npm i -g pnpm --prefix ~/.local`, or corepack if allowed). Do not use sudo unless the owner approves.
Check: `node -v`, `pnpm -v`.

### 2. Hermes is up (read-only)
`hermes --version`, `systemctl --user is-active hermes-gateway`, and
`curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8642/health` must print `200`.
If not, STOP and tell the owner. Also confirm 8642 and 9119 listen on 127.0.0.1 only (`ss -tlnp`).

### 3. Postgres in Docker
Container `mibbo-postgres`, image `postgres:16`, named volume, published ONLY as `127.0.0.1:5432:5432`,
database `mibbo`, superuser `mibbo_owner`, password generated randomly by your script (never printed).
Check: `docker port mibbo-postgres` shows `127.0.0.1`, never `0.0.0.0`; `pg_isready` succeeds.
If the container already exists, reuse it; never delete a volume without the owner's approval.

### 4. `scripts/vps/setup.sh` (author it; idempotent)
Safe to run twice: never regenerate or overwrite an existing secret or `.env` value. It must:
1. Generate random values for the owner DB password, `MIBBO_APP_DB_PASSWORD` and `BETTER_AUTH_SECRET` only if missing.
2. Write `web/apps/api/.env` (mode 600) with: `NODE_ENV=development`, `SIGNUPS_ENABLED=true`,
   `REQUIRE_EMAIL_VERIFICATION=false`, `HERMES_BASE_URL=http://127.0.0.1:8642`, `HERMES_PROFILE=` (empty),
   `WEB_ORIGIN` and `BETTER_AUTH_URL` set to `http://localhost:5174` until the real URL is known,
   `DATABASE_URL` (as `mibbo_app`) and `MIGRATION_DATABASE_URL` (as `mibbo_owner`) pointing at `127.0.0.1:5432`.
3. Copy `API_SERVER_KEY` from `~/.hermes/.env` into `HERMES_API_KEY` by script, without printing it.
4. Run `db:migrate` then `db:setup-role`.
5. Print only `done` and the names of anything it skipped.
Check: `git check-ignore -v web/apps/api/.env` shows it is ignored; `stat -c %a` shows `600`.

### 5. Install and test
`cd web && pnpm install --frozen-lockfile`. Then `pnpm --filter @mibbo/api check` and `pnpm --filter @mibbo/api test`
with the database variables exported by script from the `.env` (do not print them).
Report passed / failed / skipped. Database-backed tests must run, not skip. Fix nothing silently: report failures.

### 6. Run it
Create systemd USER services (linger is already on for this user; verify with `loginctl show-user $USER | grep Linger`):
- `mibbo-api`: runs the API with its `.env`, `Restart=always`, listens on `127.0.0.1:3001`.
- `mibbo-web`: runs the dashboard dev server `--host 127.0.0.1 --port 5174` with `VITE_ALLOWED_HOSTS` set.
  If `vite.config.ts` does not read `VITE_ALLOWED_HOSTS` into `server.allowedHosts`, add that minimal change
  (default empty list). A Vite dev server rejects unknown host names ("Blocked request"), and the published
  URL has its own host name.
This dev-server setup is for PRIVATE owner testing only. Before real clients, switch to a production build served
as static files, `NODE_ENV=production`, a restricted `HERMES_PROFILE`, and sign-up off.
Check: `curl -s http://127.0.0.1:3001/ready` returns ok; `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5174/` returns 200;
`curl` through port 5174 to `/ready` is NOT required, but `/api/auth/capabilities` through 5174 must return JSON (proves the proxy).

### 7. Publish (the OWNER runs this)
Tell the owner to run: `instabox-port publish 5174 --private`. It prints a long HTTPS URL containing a secret token;
treat it like a password. Ask the owner for the URL (they may paste it; never store the token in the repo or logs).
Then author and run `scripts/vps/set-url.sh <url>`: use only the ORIGIN (scheme + host, no path, no query, no token)
for `WEB_ORIGIN` and `BETTER_AUTH_URL`; add the host name to `VITE_ALLOWED_HOSTS`; restart both services.
(UNVERIFIED: how InstaBox's private token interacts with cookies; if sign-in fails, report the exact behavior.)

### 8. Owner test (the owner does this in the browser)
Open the URL, sign up, open Maya, send "Hello". Success = a reply streams in.
If sign-up is closed, check `SIGNUPS_ENABLED` and `/api/auth/capabilities`.

### 9. Lock down after the owner has an account
Author `scripts/vps/lock-signups.sh`: sets `SIGNUPS_ENABLED=false` and restarts the API. Run it only when the owner says so.

### 10. Rotate the Hermes key (ASK the owner first)
The old key was exposed in chat history. With the owner's approval, author `scripts/vps/rotate-hermes-key.sh`:
generate a new key, write it to `~/.hermes/.env` as `API_SERVER_KEY` (replace or append), write the same value to
Mibbo's `.env` as `HERMES_API_KEY`, run `hermes gateway restart`, restart `mibbo-api`, and check `/health` = 200.
Never print the key. Make a timestamped backup of `~/.hermes/.env` first (mode 600).

### 11. Verify and report
Author `scripts/vps/verify.sh` (PASS/FAIL lines, no secrets): services active; API `/ready` ok;
Postgres published on loopback only; nothing listening on 0.0.0.0 except sshd; Hermes health 200;
`.env` mode 600 and ignored; a repo secret scan finds no keys; tests pass.

## Definition of done

1. `verify.sh` is all PASS and the tests passed (not skipped).
2. The owner signed in through the published URL and received a streamed reply from Maya.
3. Only the dashboard port is published; the API, Postgres and both Hermes ports are loopback-only.
4. Secrets exist only in git-ignored `.env` files with mode 600.

## Troubleshooting

| Symptom | Likely cause | What to check |
|---|---|---|
| "Blocked request. This host is not allowed" | Vite host check | add the published host to `VITE_ALLOWED_HOSTS`, restart `mibbo-web` |
| 502 from the published URL | dashboard not listening, wrong port | `ss -tlnp | grep 5174`, `systemctl --user status mibbo-web` |
| 403 on `/rpc` or sign-in fails | origin mismatch (CSRF/trusted origin) | `WEB_ORIGIN` and `BETTER_AUTH_URL` must equal the browser origin exactly |
| Chat says Hermes unreachable | Hermes down or key mismatch | Hermes `/health`; compare key NAMES only; restart API after changing env |
| "refuse chat" error | `NODE_ENV` is not development and no profile set | set `HERMES_PROFILE` or use development for owner-only tests |
| Database auth failed | password mismatch after recreating the container | rerun `setup.sh` steps 1 and 4 with the owner's approval to reset |
| Build killed / out of memory | low RAM | memory flags above; build one package at a time |
| `no space left on device` | disk | `df -h`, `docker system df`; move work to the larger filesystem |

## At the end

1. Report: passed, failed, unverified; files created or changed; the commands to start, stop and restart everything.
2. Show a diff proposing edits to THIS skill for every problem you hit. Do not apply it until the owner approves.
