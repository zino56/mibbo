# Application boundaries

Paths below are relative to web/. Start with apps/web/src/App.tsx for navigation,
lib/query/rpc.ts for requests and apps/api/src/app.ts for server composition.

1. Vite proxies /api and /rpc to Hono in development. Better Auth owns sessions.
   The selected workspace gives request context. For a separately named workspace,
   validate membership and the required role on that target before database access.
2. apps/api/src/router.ts and routes/context.ts define the implemented subset of
   packages/contracts. A schema or dashboard control alone does not imply a handler.
   Keep tenant work inside db/rls.ts transactions with the limited application role.
3. routes/threads.ts records user text and replays sends by conversation and nonce.
   The process queues work and emits live updates. hermes/runtime.ts and the Gateway
   client map sessions and interpret streams. The database stores completed messages.
   A send receipt alone cannot prove completion after a crash.
4. packages/core projects events into the transcript. The composer guards repeated
   submits. Deployment-wide Hermes observation requires operator checks independent
   of workspace ownership.

The [business runtime registry](HERMES_RUNTIMES.md) selects a dedicated
loopback Gateway and named profile after tenant and employee resolution.
Only the operator entry point manages Docker. The API reads bindings and
checks Gateway policy. Personal Maya remains a development-only path.

See [decisions](DECISIONS.md) for intended boundaries and [roadmap](ROADMAP.md)
for missing capabilities. [References](REFERENCES.md) records UI provenance.
