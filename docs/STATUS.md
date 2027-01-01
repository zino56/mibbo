# Engineering status - 1 January 2027

**Current** P0.3 runtime isolation and employee provisioning. **Last closed**
P0.2 developer workflow and reproducible builds at 2046831.

- Migration 007 registers a dedicated business Gateway and named employee profiles.
  Operator commands reserve, provision, check and retire a business. Customer
  chat requires a healthy binding and a conversation session. See
  [runtime operations](HERMES_RUNTIMES.md) for deployment requirements.
- Windows verification passed both app typechecks, 55 API unit tests,
  18 database cases, 750 selected core tests, 219 composer tests, builds
  and smoke. Two fake Gateways and disposable PostgreSQL exercise routing,
  denial, retries and retirement. Docker lifecycle commands use a test double.
  See [branch CI](https://github.com/zino56/mibbo/actions/workflows/verify.yml).
- Development preserves Maya for unregistered workspaces. Production requires
  explicit provisioning. Windows Hermes 0.23.5 was source-checked. No live
  Gateway, deployment, provider or production database was touched.
- Outside the release suite, Windows desktop, terminal, signal, missing
  sandbox embed and model sanitizer timing failures remain open.

**Next** Validate a pinned disposable Hermes image and a dedicated attachment
with a fake model, including memory separation, effective tool denial and
restart. Keep the pilot private. Then begin [P0.4 durable runs](ROADMAP.md).
