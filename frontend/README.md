# Standalone Frontend Demo

Standalone extraction of `@app/ui-tokens`, `@app/ui-web`, and `@app/chat-ui` with a local offline demo app (`demo/`).

## Commands

From `my-platform/frontend/`:

```bash
pnpm install
pnpm check
pnpm build
pnpm dev
```

- `pnpm install` — Installs workspace dependencies.
- `pnpm check` — Runs TypeScript typechecking across `packages/*` and `demo/`.
- `pnpm build` — Builds the standalone demo app into `demo/dist/`.
- `pnpm dev` — Starts the Vite dev server for `demo/`.

