# Working on Mibbo

Read this file and [current status](docs/STATUS.md) first. Mibbo helps a business
owner manage AI employees. The first commercial target is a human-reviewed
customer reply grounded in business records.

## Scope

- Work in the pnpm workspace under `web/`. The root frontend and backend are historical prototypes.
- Keep the modular monolith. React calls the Hono/oRPC API. Only the server resolves membership and roles for the exact target tenant. Use the scoped PostgreSQL transaction helpers.
- Reach Hermes only through the server adapters. Use fakes for automated tests. Never expose keys, invoke paid models during verification or change a deployed runtime as part of local work.
- Read only relevant sections and call sites. Use targeted searches and diffs. Historical audits and PROJECT_MAP are dated evidence. Check current code before acting.
- Preserve unrelated edits. Check branch, upstream and status before staging explicit paths. Use focused commits, inspect staged diffs for secrets and push only when authorized. Keep main and deployment separate.

## From web/

Use Node 24.11.0 and pnpm 10.33.2. Run `pnpm install --frozen-lockfile`.
Use `pnpm dev` with a configured development database. Run focused Vitest files
during iteration. Run `pnpm check`, `pnpm test:unit`, `pnpm test:integration`,
`pnpm build` and `pnpm smoke` together with `pnpm verify` before release.

- Never test with deployment data or credentials. Database tests create disposable Linux Docker containers and verify identity and roles before migrating. Keep those checks intact. Do not reset Docker or reuse existing databases.
- Add new backward-compatible numbered SQL files. Never edit an applied migration. Review compatibility and restore plans before any authorized rollout.
- Done means relevant tests and regression coverage, types, builds, smoke checks, scoped diff review and an updated STATUS after milestones. Report failures, skips and unverified behavior explicitly. Quote only relevant errors and summarize green runs. Keep routine reports under 300 words.

See [testing](docs/TESTING.md), [architecture](docs/ARCHITECTURE.md),
[decisions](docs/DECISIONS.md), [roadmap](docs/ROADMAP.md) and
[deployment](docs/DEPLOYMENT.md).
