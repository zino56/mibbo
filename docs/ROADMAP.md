# Milestone acceptance criteria

| Milestone | Evidence required to close |
| --- | --- |
| P0.1 Tenant safety | Target-specific role checks deny outsiders and insufficient roles and allow authorized members. Real sessions and FORCE RLS pass against verified disposable PostgreSQL. Unsafe test inputs fail before migration. |
| P0.2 Developer workflow | A clean frozen install passes types, selected regression suites, disposable database tests, both builds and isolated artifact smoke on the feature branch. CI runs automatically with read-only permissions. |
| P0.3 Runtime isolation | Provision an employee explicitly without development seeding. Two businesses have separate restricted Hermes homes, keys and tools. Negative tests prove cross-business routing fails and disabled tools remain blocked. Verify operator access and offboarding. |
| P0.4 Durable execution | Store ordered turns, leases, upstream IDs and terminal states in PostgreSQL. Restart and replay tests preserve order and prevent duplicate replies. Interrupted streams, cancellations and uncertain outcomes remain visible. |
| P0.5 Operations | Install pinned Compose artifacts on a fresh host. Demonstrate persistent storage, TLS and streaming, health alerts, a backup restored in isolation, a compatible upgrade and rollback. Repeated installer runs preserve data. |
| P1 Owner workflow | Connect one authorized application. Each draft cites approved business facts. Editing invalidates prior approval. Log decisions, delivery receipts and human takeover. Duplicate events cause no duplicate send. |
| P2 Commercial employee | One paying pilot handles a real inquiry through evidence, review, delivery and escalation. Agree quality, response time and cost targets with the owner and measure them. Hide unsupported controls. |
| P3 Self-service | Demonstrate independent onboarding, billing reconciliation, budgets, cancellation and deletion. Load and recovery drills meet agreed service targets before scaling. |
