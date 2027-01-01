# Business runtime operations

## Boundaries

Use migration 007 after 001?006. The database owner manages business_runtimes
and employee_profiles under forced tenant RLS. The serving role only reads
these tables. The binding contains the plan fingerprint, profile key digest,
home identifier, mode, port and version. PostgreSQL owns employees, business
records, conversations and transcripts. Each employee has a named profile
with its own Hermes memory. Memory is for employee learning. Treat business
facts as authoritative only when they come from approved PostgreSQL records.
The current schema gives each employee one conversation. Its session mapping
is claimed atomically and can be replaced after a confirmed missing session.

Serve the API as an unprivileged account without Docker access, an operator
database URL or provider credentials. Give it read-only access to the manifest
directory. Run the operator CLI separately with its own OS account. Whoever
holds the operator DB role and Docker access controls provisioning. There is
no dashboard provisioning endpoint. The admin overview still describes the
legacy Gateway. Never use that overview as a business readiness signal.

## Prepare a plan

Start with an empty workspace. Keep the owner-testing database and Maya's
Gateway separate. Never point a business at the personal Gateway. In exact
development only, unregistered workspaces can seed Maya and route her using
the existing settings. A registered workspace cannot use that exception.

Set MIBBO_RUNTIME_DIR to a private directory outside the checkout. Store one
UTF-8 JSON file named with the canonical tenant UUID followed by .json. Use
restricted ACLs. The same manifest must be available to the operator and API.
The following is a template. Replace every placeholder before validation.

```json
{
  "tenantId": "<existing tenant UUID>",
  "homeId": "<new persistent UUID for this installation>",
  "mode": "attach",
  "port": 18642,
  "version": "<exact reviewed x.y.z>",
  "isolationReviewed": true,
  "employees": [
    { "name": "Support", "profile": "support", "key": "<unique random 32-byte hex bearer>" }
  ]
}
```

Use one entry per employee, up to 32. Set the review flag only after the
checks below. The first plan reserves the entire roster, even if activation
fails. Keep the same order and values on retries. Duplicate ports, home IDs
and profile keys across businesses fail. The plan is immutable in this phase.
Changes to staff, keys or images need a separately reviewed migration.

- **Attach** an existing, dedicated multiplexed Gateway on IPv4 loopback.
  Preconfigure a separate home, resource limits, provider account and default
  key for this business. Create the named profiles with separate API_SERVER_KEY
  values. Configure platform_toolsets.api_server as the list containing only
  memory. Disable MCP servers, plugins, channel adapters, arbitrary tools and
  untrusted startup hooks. Inspect effective settings on the dedicated host.
  Confirm that other businesses cannot access this storage or listener.
  Attaching sends read-only health and compatibility requests. It cannot
  establish filesystem isolation or resource limits from Gateway responses.
- **Docker** uses mode docker and an additional image field containing a
  trusted, locally available repository@sha256 digest. Require the Hermes
  image layout with /opt/hermes/.venv/bin/python and hermes, UID 10000 and
  HERMES_HOME=/opt/data. Review the image for hidden extensions. Use a local
  Linux Docker engine. Set MIBBO_MODEL and a separate business-specific
  OpenAI MIBBO_MODEL_KEY in the operator process only. A networkless helper
  initializes the named volume via stdin. Each business has a dedicated
  bridge, loopback port and container with a read-only root, no capabilities,
  no privilege escalation, one CPU, 2 GiB memory and 256 PIDs. The writable
  home contains credentials and memory. Protect and back it up accordingly.
  Enforce disk quotas and outbound access separately on the host. Do not
  allow untrusted code in this environment.

## Operator commands

Set MIBBO_OPERATOR_DATABASE_URL to the authorized owner role on the intended
database. There is no DATABASE_URL fallback. From web/ use these commands
with the actual tenant UUID. The built equivalent is
`node dist/operator/main.js <action> <uuid>` from apps/api.

```sh
pnpm --filter @mibbo/api runtime provision <uuid>
pnpm --filter @mibbo/api runtime health <uuid>
pnpm --filter @mibbo/api runtime retire <uuid>
```

1. Provision reserves the plan, creates employees and conversations together
   and then releases database locks before Docker or network work. Pending
   employees may be visible. Chat requires activation. If interrupted, repair
   the underlying service and repeat provision with the identical plan.
   Verify container and volume labels before any manual recovery. Never
   delete a volume to recover startup. Serialize operator actions per tenant.
2. Health requires the active plan, exact version, authenticated named
   capabilities, session creation and streaming routes, readable session
   API and a memory-only enabled tool list. The default endpoint must reject
   each employee key. No session body is retained. Health makes no model
   call. The API checks before accepting a new turn and again when queued
   work begins. A failed check blocks new work. No completion fallback is
   allowed for business profiles.
3. Retire is terminal. It blocks dispatch in PostgreSQL first, then stops
   the matching managed container. Retry retire after a stop failure.
   Drain in-flight work first. Already dispatched requests may finish.
   For attach, stop the dedicated service separately. Revoke keys and
   archive or remove private manifests under the retention policy. Records,
   reservations and volumes are preserved. Retirement does not erase data.

## Compatibility evidence and rollout gate

On 1 January 2027 the Windows installation stamp reported 0.23.5. Read-only
source inspection confirmed the named profile key check, /health version,
/v1/capabilities, /v1/toolsets, /api/sessions, chat stream and assistant.delta
and assistant.completed events. The reference checkout 54bcf3c4 has no
release stamp. The reported host version 0.23.6 remains unverified.
The name hermes can alias the default profile. Both hermes and default are
rejected. Tool reporting excludes default MCP servers. The operator review
is essential even after a successful probe.

Automated verification uses real disposable PostgreSQL, fake Gateways and a
Docker command double. It establishes Mibbo routing and rejection behavior.
Before customer use, test a pinned disposable Hermes image and a dedicated
attachment with a local fake model. Confirm two isolated homes and keys,
attempt a disabled tool, verify memory separation and persistence, restart,
replay the same plan and retire one business while the other remains healthy.
No live installation, real model, image boot or host policy is certified here.
Remote transports are deferred. Extend the resolver and probe together
without allowing browser-controlled destinations.
