# Modifications to Upstream Apache-2.0 Files

In accordance with Section 4(b) of the Apache License, Version 2.0, this document lists all files removed or modified from the upstream `rakazo` packages (`ui-tokens`, `ui-web`, `chat-ui`).

## Removed Files & Directories
- `packages/ui-tokens/scripts/` — Removed icon-export scripts (`export-brand.ts`, `export-app-icons.ts`, `tsconfig.json`) and `sharp` dependency.
- `packages/ui-tokens/assets/` — Removed brand icon assets (`Rakazo.icon/`, `app-icons/`, `README.md`).
- `packages/chat-ui/src/markdown-math.ts`, `markdown-math.web.tsx`, `markdown.web.math.test.tsx` — Removed KaTeX/`remark-math` math renderer.
- `packages/chat-ui/src/mermaid.ts`, `mermaid.web.ts`, `mermaid.*.test.ts`, `markdown.web.diagram.test.tsx` — Removed Mermaid diagram renderer.
- `packages/chat-ui/src/native/`, `markdown.native.tsx`, `markdown.native.test.tsx`, `native-test-stubs.tsx`, `enriched-markdown-test-stub.tsx` — Removed React Native markdown renderer and `prism-react-renderer` highlighter.

## Modified Files
- `packages/ui-tokens/package.json` — Renamed package to `@app/ui-tokens`; removed `sharp`, `vitest`, and `export:*` scripts.
- `packages/ui-tokens/src/index.ts`, `src/tokens.css` — Renamed storage key `rakazo.uiAppearance` to `app.uiAppearance` and updated package references to `@app/ui-tokens`.
- `packages/ui-web/package.json` — Renamed package to `@app/ui-web`; replaced `@rakazo/ui-tokens` with `@app/ui-tokens`; removed `@rakazo/contracts` and `@rakazo/core` dependencies.
- `packages/ui-web/tsconfig.json` — Added `@app/shims/*` and `@app/ui-web/*` path mappings; excluded `**/*.test.*`.
- `packages/ui-web/components.json` — Updated internal `@rakazo/ui-web` alias to `@app/ui-web`.
- `packages/ui-web/src/styles.css`, `src/logo-avatar.css` — Renamed `.rakazo-*` CSS classes and `@keyframes` to `.app-*` and `@app-` comments.
- `packages/ui-web/src/bot-avatar.tsx`, `src/bot-avatar-activity.tsx`, `src/group-avatar.tsx`, `src/logo-avatar.tsx`, `src/logo-avatar-body.tsx`, `src/model-settings-fields.tsx`, `src/copy-text.ts`, `src/hooks/use-logo-avatar-layers.ts`, `src/lib/control-size.ts`, `src/lib/sync-avatar-animations.ts`, `src/components/ui/*.tsx` — Replaced `@rakazo/contracts` and `@rakazo/core` imports with `@app/shims/contracts` and `@app/shims/core`; replaced `@rakazo/ui-tokens` and `@rakazo/ui-web` imports with `@app/ui-tokens` and `@app/ui-web`; removed `Rakazo` brand strings, `--rakazo-*` CSS variables, and `rakazoDesktop` global name.
- `packages/chat-ui/package.json` — Renamed package to `@app/chat-ui`; removed `katex`, `mermaid`, `prism-react-renderer`, `remark-math`, React Native deps, and `@rakazo/contracts`/`@rakazo/core`/`@rakazo/logging` deps; removed `./native` and `./mermaid` exports.
- `packages/chat-ui/tsconfig.json` — Added `@app/shims/*` path mapping; excluded `**/*.test.*`.
- `packages/chat-ui/src/markdown.web.tsx` — Removed KaTeX math and Mermaid diagram rendering, keeping plain text and basic GFM markdown (headings, lists, bold, links, tables, plain code blocks).
- `packages/chat-ui/src/hooks.ts`, `src/markdown.ts`, `src/markdown-table.tsx`, `src/page-state.ts`, `src/table-utils.ts`, `src/use-compatible-model-discovery.ts` — Replaced `@rakazo/*` imports with `@app/shims/*`, `@app/ui-tokens`, and `@app/ui-web`; renamed `rakazo-mention:` URL scheme to `app-mention:`.

## Added Files
- `LICENSE`, `NOTICE` — Copied from upstream root as required by Apache-2.0.
- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `README.md`, `CHANGES.md` — Standalone workspace configuration and documentation.
- `src/shims/contracts.ts`, `src/shims/core.ts` — Minimal local shims replacing `@rakazo/contracts` and `@rakazo/core`.
- `demo/` — Standalone offline demo application (`index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`, `src/App.tsx`, `src/main.tsx`, `src/styles.css`, `src/api/stub.ts`).

