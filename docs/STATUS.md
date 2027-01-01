# Engineering status - 1 January 2027

**Current milestone** P0.2 developer workflow and reproducible builds.
**Last completed** P0.1 tenant authorization and disposable database verification.

- Windows verification passed both app typechecks, 53 API unit and 17 PostgreSQL tests, 750 selected core tests and 219 composer tests. Coverage includes target roles, concurrent nonce replay, native and queued fake Gateway streams, failure and cancellation, operator checks and pointer cancellation.
- A clean export passed frozen offline installation, production builds and isolated API health, web entry and migration packaging checks. Verify the [branch workflow](https://github.com/zino56/mibbo/actions/workflows/verify.yml) for Linux results.
- Wider core diagnostics initially found 15 failures and 36 skips. The signup expectation now matches closed registration. Secret matcher timing varies under CPU contention. Outside the release selection, desktop lifecycle, terminal, signal, missing sandbox embed and model sanitizer timing failures remain open on Windows.
- Development can seed Maya. Production needs explicit provisioning, a restricted runtime per business and durable work recovery. Live deployment and Hermes were untouched and remain unverified. Keep the pilot private.

**Next** P0.3 operator provisioning and a two-business isolation test. See [roadmap](ROADMAP.md).
