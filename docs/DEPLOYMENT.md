# Release artifacts and deployment boundary

For migration 007, runtime credentials and operator commands see
[business runtime operations](HERMES_RUNTIMES.md).

No automatic deployment. The pilot remains private. The live host, service
paths, database revision and Hermes version need separate reconciliation.
The historical setup notes describe owner testing only.

From web/ use the frozen install and [release gate](TESTING.md). Retain the
commit ID with both outputs. Do not ship the checkout or local environment files.

- Serve apps/web/dist as static assets with SPA fallback. Route /api and /rpc
  to the loopback API before that fallback. Terminate HTTPS and preserve streaming.
  Catalog updates are a separate reviewed change via
  `pnpm --filter @mibbo/web i18n:extract`.
- Copy the complete apps/api/dist directory. Use Node 24.11.0 and run
  `node --enable-source-maps index.js` there. In the workspace the equivalent
  is `pnpm --filter @mibbo/api start`. Keep server files private.
- Inject NODE_ENV=production, WEB_ORIGIN, BETTER_AUTH_URL, a random
  BETTER_AUTH_SECRET of at least 32 characters and the restricted application
  DATABASE_URL at runtime. Validate mail, signup policy, proxy trust and verified
  operators separately. Require a restricted Hermes profile and private Gateway
  settings before enabling chat.
- Migration is a separate authorized operation. Confirm target, backup and
  restore evidence first. Supply MIGRATION_DATABASE_URL to the migration job
  only. Run `node db/migrate.js` from the server artifact. The runner falls
  back to DATABASE_URL so exclude that variable from the job. Never grant
  migration access to the serving role.
- /health checks liveness. /ready checks database connectivity. Neither proves
  model access, tenant isolation or reply delivery. Keep the previous compatible
  application artifacts for rollback. Stop rollout if checks fail.

Compose packaging, backup automation and upgrade drills are tracked in
[the roadmap](ROADMAP.md).
