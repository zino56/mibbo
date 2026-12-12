# References

## Rakazo UI Packages
- **Source repository**: `https://github.com/elie222/rakazo.git`
- **Commit hash**: `faa9827c8301b63d99fcfbdb45b8acf547ca8611`
- **Source paths**:
  - `packages/ui-tokens` -> `my-platform/frontend/packages/ui-tokens`
  - `packages/ui-web` -> `my-platform/frontend/packages/ui-web`
  - `packages/chat-ui` -> `my-platform/frontend/packages/chat-ui`
- **License**: Apache License, Version 2.0 (`my-platform/frontend/LICENSE`, `my-platform/frontend/NOTICE`)
- **Modifications**: Documented in `my-platform/frontend/CHANGES.md`

## Full Rakazo Web App Copy (`my-platform/web/`)
- **Source repository**: `https://github.com/elie222/rakazo.git`
- **Commit hash**: `faa9827c8301b63d99fcfbdb45b8acf547ca8611`
- **Source paths**:
  - `apps/web` (excluding `e2e/` and `server/`) -> `my-platform/web/apps/web`
  - `packages/{ui-tokens,ui-web,chat-ui,page-kit,i18n,contracts,core,logging}` -> `my-platform/web/packages/*`
  - `lingui.config.ts`, `tsconfig.base.json`, `LICENSE`, `NOTICE` -> `my-platform/web/`
- **Excluded**: `apps/mobile` (Android/iOS), `apps/desktop`, `apps/cli`, `apps/api`, `apps/worker`, `packages/{adapters,adapter-kit,auth,db,memory,testkit}`
- **License**: Apache License, Version 2.0 (`my-platform/web/LICENSE`, `my-platform/web/NOTICE`)

