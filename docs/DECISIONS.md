# Engineering decisions

- Keep one TypeScript application and PostgreSQL. Preserve RLS and independently
  authorize target membership in the API. A database context set by the server
  depends on that check.
- Bundle server entry points and their workspace TypeScript dependencies with
  esbuild. Keep typechecking separate. Copy SQL next to the migration runner.
  Run the packaged server from an isolated directory to catch source tree dependencies.
- Keep catalog extraction explicit so production builds cannot rewrite translations.
- Use the same disposable Docker harness locally and in CI. Independent fixtures
  allow real policy and session checks without sharing a database.
- Use one restricted Gateway per business, separate named employee profiles
  and mandatory sessions. [Operator provisioning](HERMES_RUNTIMES.md) owns lifecycle.
  Session identifiers cannot isolate tools or files. Start with reviewed drafts
  and manual delivery. Revisit infrastructure when measured demand warrants it.
