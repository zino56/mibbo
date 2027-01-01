# Engineering status - 1 January 2027

**Current** P0.3.1 runtime acceptance corrections. **Last closed** P0.2.
Keep the pilot private pending the [OpenCode retest](P0.3.1_OPENCODE_RETEST.md).

- OpenCode tested 5c9dd5a on isolated Hermes 0.23.6 containers. Isolation,
  memory, session reuse and retirement passed with a test-only provider
  override. Native endpoint provisioning and failed-start recovery failed.
- [Managed provisioning](HERMES_RUNTIMES.md) now supports an operator-only
  model endpoint, checks profile drift, verifies network and port bindings,
  recovers failed starts and uses Docker init with a 45-second grace period.
  Maya remains development-only. No production or live Hermes changes.
- Local synthetic tests checked two provider credentials and endpoint drift.
  Disposable Linux Docker containers reproduced an empty port binding and
  recovered after the conflict cleared. The second retry retained the ID.
  See [branch CI](https://github.com/zino56/mibbo/actions/workflows/verify.yml).
- Outside the release suite, Windows desktop, terminal, signal, missing
  sandbox embed and model sanitizer timing failures remain open.

**Next** Repeat the two failed checks against the pinned Hermes image, confirm
independent provider credentials and measure retirement exit status.
