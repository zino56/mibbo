---
name: connect-hermes
description: Connect the Mibbo API to a Hermes Agent runtime (native or Docker) so employees chat, are created and are controlled from Mibbo. Use for any task touching the Hermes connection, employee provisioning, tool permissions or runtime health.
---

# Skill: connect Mibbo to Hermes Agent

Save as `docs/agent-skills/connect-hermes/SKILL.md`. Works for any coding agent
(OpenCode, Antigravity, Claude Code). Follow the steps in order. Do not skip checks.

## Core idea (do not re-debate)

- Mibbo is the control layer. Hermes is the engine. An employee = one Hermes profile.
- Browsers never talk to Hermes. Only the Mibbo API does, over a private address.
- The browser never sees or sends a Hermes profile name, endpoint, path or key.
- Employees never publish or send anything themselves. They propose; Mibbo executes
  after the owner approves. Mibbo's own approvals table is the authority.
- Text written by outsiders (leads, comments, DMs) is untrusted and never changes tools or permissions.

## Rules for the agent

- Never read, print, log or commit `.env` files, keys, tokens or passwords. Report variable NAMES only.
- Do not invent Hermes routes. Use only routes listed in `documentation/facts-hermes-api-surface.md`
  and verified against the installed version. Mark anything else UNVERIFIED.
- One step at a time. After each step run its check and show the result. Stop at the first failure,
  report the exact error, and do not work around it silently.
- Do not modify Hermes's own files except through documented Hermes routes or commands.
- Do not publish any port. Tell the owner which command to run.

## Two channels to Hermes (keep them separate)

| Channel | Address (default) | Used for | Who may use it |
|---|---|---|---|
| Chat server | `http://127.0.0.1:8642`, header `Authorization: Bearer <API_SERVER_KEY>` | health, chat, runs, events, stop, jobs, toolset list | Mibbo API (chat path) |
| Dashboard server | `http://127.0.0.1:9119`, dashboard session token | profiles, SOUL, model, skills, toolsets, MCP | Provisioner module ONLY |

The dashboard token can edit config, read stored secrets and write files. It lives only in the
provisioner's server environment and is never reachable from user input or the browser.

Profile prefix on the chat server: `/p/<profile>/...` (verified in code, test on the installed version).

## Environment variable names (values never printed)

Chat path: `HERMES_BASE_URL`, `HERMES_API_KEY`.
Provisioner only: `HERMES_ADMIN_URL`, `HERMES_ADMIN_TOKEN`.
Database: `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `MIBBO_APP_DB_PASSWORD`.

## Step 1: identify the runtime (read-only)

Report: Hermes version, native or Docker, which ports listen and on which address, whether the
chat server and the dashboard server are running. Commands: `hermes --version`,
`systemctl --user is-active hermes-gateway` (native) or `docker ps` (Docker),
`ss -tlnp | grep -E ':(8642|9119)'`.
Check: the chat server and dashboard bind to `127.0.0.1` (native) or are NOT published (Docker).

## Step 2: health and capability check (read-only)

Write `scripts/hermes/check.sh`. It must:
1. `GET /health` (no auth) -> expect 200.
2. `GET /v1/capabilities` and `GET /v1/models` with the key (read from the environment, never printed).
3. `GET /p/<profile>/v1/toolsets` for each Mibbo profile and FAIL if any terminal, file or browser
   toolset is enabled for an employee profile.
Print PASS/FAIL per line. Never print the key.

## Step 3: runtime registry (database)

Table `employee_runtimes` (`tenant_id`, `employee_id`, `kind` = native|docker, `endpoint`,
`hermes_profile`, `status`, `created_at`). RLS ENABLE + FORCE, composite `(tenant_id, id)` foreign keys.
Never return `endpoint` or `hermes_profile` to the browser. The endpoint is written only by seed or
provisioner code, and must be loopback or an allowlisted internal address (SSRF protection).
The API key is NOT stored per row in V1; it comes from the API environment.
If a key per runtime is needed later, store it encrypted (AES-GCM helper) and decrypt only inside the adapter.

## Step 4: the adapter

`web/apps/api/src/hermes/runtime.ts`, interface `HermesRuntime`:
`health()`, `streamChat({ profile, messages, signal })`, `stop({ profile, runId })`.
Implementations: `HermesHttpRuntime` and `FakeHermesRuntime` (tests, no cost).
Route allowlist (default deny): `GET /health`, `POST /p/{profile}/v1/chat/completions` (stream),
`POST /p/{profile}/v1/runs/{id}/stop`. Add `/v1/runs` + `/events` later for the activity feed.
Limits: message length, history length, timeout, per-user rate limit. Log metadata only, never message text.

## Step 5: chat path

`threads.send` -> authenticate -> resolve employee in the tenant transaction (RLS) -> look up runtime
-> `streamChat` -> persist messages -> feed deltas to `threads.subscribe`. Port the streaming logic
from `backend/app/main.py` (opens the upstream stream before responding; 502 on pre-stream failure; no key in logs).
Unverified: whether cutting the connection stops the Hermes run. Test it and record the result.

## Step 6: employee creation (provisioner)

`bots.create` calls a provisioner module with VALIDATED parameters only (template id, employee name).
The profile name is generated by Mibbo (`mibbo-emp-<uuid>`), never user text. Client text goes into the
SOUL as data. Steps (dashboard server routes from the facts file, verify each):
1. `POST /api/profiles` create.  2. `PUT /api/profiles/{name}/soul` role.  3. `PUT /api/profiles/{name}/model`.
4. `POST /api/skills` install the employee pack skills.  5. `PUT /api/tools/toolsets/{name}` disable
terminal, file, browser/computer-use for that profile.  6. Verify with Step 2 check 3.
7. Insert the `employee_runtimes` row. On ANY failure: delete the profile (rollback), mark failed, report.
Test with a throwaway profile `mibbo-test-001`, then delete it.

## Step 7: Docker runtime (only on a VPS that has Docker)

- Official image: `nousresearch/hermes-agent` (pin a tag, not `latest`). Command `gateway run`.
- One container per client; data volume mounted at `/opt/data`; dashboard only if `HERMES_DASHBOARD=1`.
- Do NOT publish ports. Put Mibbo API and the containers on a shared internal Docker network and call
  `http://<container-name>:8642`. The official docs' example publishes `-p 8642:8642` on all interfaces; do not copy it.
- Memory and CPU limits per container. Non-interactive setup: write config and the key into the data
  folder by script (UNVERIFIED: a third party reports the data-dir `.env` is the reliable place because
  the image's init scrubs `--env-file`). Verify before relying on it.
- Docker control is root-equivalent. The Mibbo API user must NOT be in the `docker` group. Container
  create/stop/delete lives in a separate helper with fixed actions only.

## Definition of done

1. Health check script passes against the real runtime.
2. A message sent from the Mibbo dashboard streams a real reply from the employee's profile.
3. A created employee has no terminal/file/browser toolset (verified by route, not assumed).
4. Cross-tenant tests pass for employees, conversations, messages and runtimes.
5. No key, token, endpoint or profile name appears in any API response, log or built frontend file.
6. Tests use the fake runtime and run without Hermes.

## Troubleshooting

| Symptom | Likely cause | Check |
|---|---|---|
| Connection refused on 8642 | gateway not running or API server disabled | `hermes gateway status`; `API_SERVER_KEY` set (>=16 chars) |
| 401 | wrong or rotated key | compare names only, restart API after changing env |
| 404 on `/p/<profile>/...` | profile name wrong or missing | list profiles through the dashboard route |
| Reply empty or slow | weak or free model | try another model on the profile |
| Run hangs | a tool is waiting for Hermes approval | restrict the profile's toolset; return a clear error after a timeout |
| Works locally, fails on the VPS | tunnel or bind address | `ss -tlnp`, check `APP_HOST` |

## Report format at the end of every task

Passed, failed, unverified. Files changed. Any place this skill was wrong or unclear (propose edits, do not apply them).
