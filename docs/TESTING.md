# Developer checks

Use Node 24.11.0 and pnpm 10.33.2 on Windows or Linux. From web/ run
`pnpm install --frozen-lockfile`. Docker Desktop must use Linux containers
on Windows. Check `docker info --format "{{.OSType}}"` and confirm the
context is local. Pre-pull with `docker pull postgres:16-alpine` on a cold
machine to separate download delays from test timeouts.

Operator regression tests use Python 3 (python on Windows, python3 on Linux)
to run the profile initializer against temporary directories and a loopback fake.

## Iteration

Run the smallest affected suite first. Examples from web/ follow.

```sh
pnpm --filter @mibbo/web test hold-to-talk
pnpm --filter @mibbo/api test hermes-control operator/runtime
pnpm --filter @mibbo/api exec vitest run --mode integration workspace-authorization
pnpm --filter @mibbo/core exec vitest run --root ../.. packages/core/src/messages/events.test.ts
pnpm --filter @mibbo/api check
```

For interactive development set DATABASE_URL to a local development application
role on an already provisioned development database and NODE_ENV to development.
Run `pnpm dev` for both watchers. Vite listens on 5174 and proxies to the API on
loopback 3001. Keep live Hermes credentials out of automated checks.

## Release gate

`pnpm verify` stops on the first failing stage. Re-run individual stages to diagnose.

| Command | Coverage |
| --- | --- |
| pnpm check | API and web TypeScript including imported workspace code |
| pnpm test:unit | API without Docker, core account, messages and threads tests and web composer regression suite |
| pnpm test:integration | Entire API suite including database cases skipped in unit mode |
| pnpm build | Bundled API, migration runner and SQL, Vite production output |
| pnpm smoke | Web entry script, SQL byte comparison, migration import and isolated API /health |

For the wider core suite run `pnpm --filter @mibbo/core test`. It also exercises
desktop and sandbox components outside the web release. See STATUS for failures.
The web suite here targets the composer. Use `pnpm --filter @mibbo/web test`
for the wider dashboard. Automated gateway tests use local fakes. Smoke uses
an ephemeral loopback port and a generated secret, with no live data or model.

Leave TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL unset. The integration
fixture creates fresh PostgreSQL 16 containers with tmpfs, random loopback
ports and generated credentials. It checks cluster, database, marker and roles
before migrating. A Docker error is a failed gate. Never substitute a shared
URL. Investigate interrupted runs by their mibbo.disposable labels without
pruning unrelated containers or volumes.

CI runs the same gate on relevant main and pilot branch pushes and PRs.
It caches the pnpm store. Review the run for the exact commit before release.
