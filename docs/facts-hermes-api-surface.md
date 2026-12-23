# Hermes Agent API Surface & Feature Facts

Read-only audit of `research/hermes-agent`. Every claim is tagged `VERIFIED` (with exact file path/lines) or `NOT FOUND`.

---

## 0. Authentication Overview & Remote Frontend Reachability

### A. Dashboard / Web Server (`hermes_cli/web_server.py`) — `VERIFIED`
- **Mount**: FastAPI app (`hermes_cli/web_server.py:213`) mounts all `hermes_cli/web_routers/*` routers with no prefix (`web_server.py:830-874`; `backend_migration.router` is nested in `actions.py:190`).
- **CORS (`_LocalOriginCORSMiddleware`, `web_server.py:582-596`, `web_server_boundary.py:253-266`)**: Allows **only** trusted local/configured origins (`localhost`/`127.0.0.1`/`::1` on `bound_port`, `dashboard.public_url`, or `HERMES_DESKTOP_DEV_SERVER`). Never `*`.
- **Auth modes**:
  1. **Loopback (`auth_required == False`)** (`web_server.py:463-483`): All `/api/*` routes (except `PUBLIC_API_PATHS` in `dashboard_auth/public_paths.py:9-27` and `/api/mcp/oauth/callback/*`) require `X-Hermes-Session-Token: <token>` or `Authorization: Bearer <token>` matching `_SESSION_TOKEN` (`HERMES_DASHBOARD_SESSION_TOKEN` or per-process 32-byte token).
  2. **Remote / Gated (`auth_required == True`)** (`web_server.py:374-386, 453-460`, `dashboard_auth/middleware.py:281-360`): Non-loopback binds or non-loopback `dashboard.public_url`/`webapp.public_url` require an OAuth session cookie (`request.state.session`), `Authorization: Bearer <access_token>`, or `X-Hermes-Session-Token` (only if no cookies & `"session-token"` provider is registered).
  3. **Route-level `_require_token(request)`** (`web_server.py:333-355`): Requires header session token (loopback) or `request.state.session` (gated) or `native_http_principal`.
  4. **Native HTTP (`X-Hermes-Gateway-Ticket`)** (`dashboard_auth/native_http.py:287-312`): Loopback socket only, no `Origin` header, single-use ticket.
  5. **Peer Proxy (`/api/peer/*`)** (`dashboard_auth/peer_pass.py:61-80`): Requires `Authorization: Bearer <peer_pass>` (cookies/session tokens rejected).
  6. **WebSockets** (`web_server_chat.py:204-280`, `web_server_boundary.py:269-305`): HTTP middleware does not run; handlers check Host/Origin + peer IP + `?token=` (loopback), `?ticket=` (one-use from `/api/auth/ws-ticket` or `/api/webapp/socket-ticket`), `?internal=`, or `?relay_ticket=`.

### B. Gateway API Server (`gateway/platforms/api_server.py`) — `VERIFIED`
- **Default bind**: `127.0.0.1:8642` (`api_server.py:170-185`), configurable via `API_SERVER_HOST`/`API_SERVER_PORT`.
- **CORS (`cors_middleware`, `api_server.py:627-657, 1055-1056`)**: Controlled by `API_SERVER_CORS_ORIGINS` / `config.extra["cors_origins"]` (default empty `()`; rejects browser `Origin` with `403` unless exact match or `"*"`).
- **Startup Guard**: Refuses to start if `API_SERVER_KEY` is missing or `< 16` chars (`api_server.py:3865-3922`).
- **Primary Auth (`_check_auth`, `api_server.py:1385-1429`)**: `Authorization: Bearer <API_SERVER_KEY>` (profile-scoped for `/p/{profile}/*` routes).
- **RoomLink Grants (`HermesRoom`)** (`api_server_room_grants.py:102-145`): `Authorization: HermesRoom <token>` for `/v1/room-members/*` and `/v1/runs*` (except `/steer` which requires `API_SERVER_KEY`).

---

## 1. Exhaustive HTTP & WebSocket Route Inventory

### 1A. Dashboard Routes (`hermes_cli/web_routers/*`) — `VERIFIED`

Helper-only files (0 routes): `__init__.py`, `_common.py`, `chat_ws_errors.py`, `status_public.py`.
*(Auth legend: **Std `/api/*`** = `auth_middleware` session token in loopback, or `gated_auth_middleware` cookie/bearer in remote mode, or `native_http_principal`.)*

#### `actions.py` & `backend_migration.py` (mounted via `actions.py:190`)
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `POST` | `/api/gateway/restart` | `actions.py:160` | Spawn background `hermes gateway restart` | Std `/api/*` |
| `GET` | `/api/gateway/migrate/plan` | `actions.py:169` | Dry-run plan for legacy gateway migration | Std `/api/*` |
| `POST` | `/api/gateway/migrate` | `actions.py:177` | Apply gateway config migration | Std `/api/*` |
| `POST` | `/api/gateway/drain` | `actions.py:193` | Drain active gateway work and optionally restart | Std `/api/*` |
| `POST` | `/api/hermes/update` | `actions.py:247` | Spawn background `hermes update` | Std `/api/*` |
| `GET` | `/api/hermes/update/check` | `actions.py:295` | Check for available Hermes updates | Std `/api/*` |
| `GET` | `/api/actions/{name}/status` | `actions.py:419` | Poll background action status/output | Std `/api/*` |
| `GET` | `/api/hermes/update/receipt` | `actions.py:527` | Read latest update receipt for profile | Std `/api/*` |
| `GET` | `/api/gateway/migrate/backends/plan` | `backend_migration.py:577` | Plan multi-backend migration | `_require_token` |
| `POST` | `/api/gateway/migrate/backends/apply` | `backend_migration.py:594` | Apply multi-backend migration | `_require_token` |
| `POST` | `/api/gateway/migrate/backends/restore` | `backend_migration.py:646` | Restore pre-migration backend state | `_require_token` |
| `GET` | `/api/gateway/migrate/backends/status` | `backend_migration.py:675` | Get backend migration status | `_require_token` |

#### `analytics.py`, `chat_workspaces.py`, `shared_metrics.py`, `ui_preferences.py`, `uploads.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/config/raw` | `analytics.py:33` | Read raw `config.yaml` text | Std `/api/*` |
| `PUT` | `/api/config/raw` | `analytics.py:56` | Validate and overwrite raw `config.yaml` | Std `/api/*` |
| `GET` | `/api/analytics/usage` | `analytics.py:115` | Return token/cost/session usage analytics | Std `/api/*` |
| `GET` | `/api/analytics/models` | `analytics.py:332` | Return per-model usage breakdown | Std `/api/*` |
| `GET` | `/api/chat/workspaces` | `chat_workspaces.py:72` | List workspace directories for new chats | Std `/api/*` |
| `GET` | `/api/shared-metrics/consent` | `shared_metrics.py:34` | Get shared metrics consent status | Std `/api/*` |
| `PUT` | `/api/shared-metrics/consent` | `shared_metrics.py:39` | Update shared metrics consent | Std `/api/*` |
| `GET` | `/api/ui-preferences` | `ui_preferences.py:30` | Get UI preferences (surface: `ui_preferences`) | Std `/api/*` |
| `PATCH` | `/api/ui-preferences` | `ui_preferences.py:38` | Update UI preferences (surface: `ui_preferences`) | Std `/api/*` |
| `POST` | `/api/chat/file-upload` | `uploads.py:22` | Upload chat file attachment (surface: `browser_files`) | Std `/api/*` |

#### `audio.py` & `display.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `POST` | `/api/audio/transcribe` | `audio.py:89` | Transcribe uploaded audio via STT | Std `/api/*` |
| `GET` | `/api/audio/voice-config` | `audio.py:152` | Get voice/TTS/STT config | Std `/api/*` |
| `GET` | `/api/audio/voice-live/status` | `audio.py:183` | Check live voice status | Std `/api/*` |
| `POST` | `/api/audio/voice-live/session` | `audio.py:193` | Create ephemeral live voice session | Std `/api/*` |
| `GET` | `/api/audio/elevenlabs/voices` | `audio.py:223` | List ElevenLabs voices | Std `/api/*` |
| `POST` | `/api/audio/speak` | `audio.py:298` | Synthesize text to speech audio | Std `/api/*` |
| `POST` | `/api/audio/tts-lease` | `audio.py:355` | Acquire/release local TTS model lease | Std `/api/*` |
| `POST` | `/api/audio/stt-lease` | `audio.py:492` | Acquire/release local STT model lease | Std `/api/*` |
| `WS` | `/api/audio/transcribe-stream` | `audio.py:527` | Streaming STT WebSocket | WS auth (`?ticket=`, subprotocol grant, or loopback `?token=`) |
| `WS` | `/api/audio/speak-stream` | `audio.py:610` | Streaming TTS WebSocket | WS auth (`?ticket=`, subprotocol grant, or loopback `?token=`) |
| `WS` | `/api/display/ws` | `display.py:76` | RFB/VNC bridge for Bot Desktop screen | WS Host/Origin + `?ticket=` (`provider=="bot-desktop"`) |

#### `chat_ws.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `WS` | `/api/console` | `chat_ws.py:241` | Interactive Hermes Console WebSocket | WS gate (`?token=` loopback; `?ticket=`/`?token=` gated) |
| `WS` | `/api/pty` | `chat_ws.py:475` | Embedded TUI PTY terminal WebSocket | WS gate (`?token=` loopback; `?ticket=`/`?token=` gated) |
| `WS` | `/api/ws` | `chat_ws.py:650` | JSON-RPC chat/gateway sidecar WebSocket | WS sidecar (`?ticket=`, `?internal=`, or `?token=`) |
| `WS` | `/api/pub` | `chat_ws.py:728` | Internal PTY-to-dashboard event publisher WS | WS sidecar (`?internal=`, `?ticket=`, or `?token=`) |
| `WS` | `/api/events` | `chat_ws.py:740` | Dashboard event subscriber WebSocket | WS sidecar (`?ticket=` or `?token=`) |

#### `config_env.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/config` | `config_env.py:82` | Get redacted effective/profile config | Std `/api/*` |
| `GET` | `/api/config/defaults` | `config_env.py:96` | Get config schema defaults | **Public** (`PUBLIC_API_PATHS`) |
| `GET` | `/api/config/schema` | `config_env.py:101` | Get config JSON schema | **Public** (`PUBLIC_API_PATHS`) |
| `GET` | `/api/egress/status` | `config_env.py:114` | Get network egress/proxy status | Std `/api/*` |
| `PUT` | `/api/config` | `config_env.py:140` | Update config fields | Std `/api/*` |
| `GET` | `/api/env` | `config_env.py:283` | List `.env` keys with masked values | Std `/api/*` |
| `PUT` | `/api/env` | `config_env.py:352` | Set `.env` variables | Std `/api/*` |
| `DELETE` | `/api/env` | `config_env.py:1194` | Delete an `.env` key | Std `/api/*` |
| `POST` | `/api/env/reveal` | `config_env.py:1212` | Reveal a stored `.env` secret value | Std `/api/*` + `_require_token` |
| `GET` | `/api/providers/custom-endpoints` | `config_env.py:847` | List custom OpenAI-compatible endpoints | Std `/api/*` |
| `POST` | `/api/providers/custom-endpoints` | `config_env.py:860` | Add/update custom provider endpoint | Std `/api/*` |
| `POST` | `/api/providers/custom-endpoints/{endpoint_id}/activate` | `config_env.py:894` | Activate custom provider endpoint | Std `/api/*` |
| `DELETE` | `/api/providers/custom-endpoints/{endpoint_id}` | `config_env.py:948` | Delete custom provider endpoint | Std `/api/*` |
| `POST` | `/api/providers/custom-endpoints/validate` | `config_env.py:980` | Test custom endpoint connectivity | Std `/api/*` |
| `POST` | `/api/providers/validate` | `config_env.py:1125` | Validate provider API credentials | Std `/api/*` + `_require_token` |

#### `cron.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/cron/jobs` | `cron.py:778` | List cron jobs | Std `/api/*` |
| `GET` | `/api/cron/jobs/{job_id}` | `cron.py:783` | Get a single cron job | Std `/api/*` |
| `GET` | `/api/cron/jobs/{job_id}/runs` | `cron.py:788` | List run history for a cron job | Std `/api/*` |
| `POST` | `/api/cron/jobs` | `cron.py:793` | Create a cron job | Std `/api/*` |
| `GET` | `/api/cron/delivery-targets` | `cron.py:798` | List valid cron delivery targets | Std `/api/*` |
| `PUT` | `/api/cron/jobs/{job_id}` | `cron.py:824` | Update a cron job | Std `/api/*` |
| `POST` | `/api/cron/jobs/{job_id}/pause` | `cron.py:829` | Pause a cron job | Std `/api/*` |
| `POST` | `/api/cron/jobs/{job_id}/resume` | `cron.py:834` | Resume a paused cron job | Std `/api/*` |
| `POST` | `/api/cron/jobs/{job_id}/trigger` | `cron.py:839` | Trigger immediate cron job run | Std `/api/*` |
| `POST` | `/api/cron/jobs/{job_id}/cancel` | `cron.py:844` | Cancel active cron job run | Std `/api/*` |
| `DELETE` | `/api/cron/jobs/{job_id}` | `cron.py:849` | Delete a cron job | Std `/api/*` |
| `POST` | `/api/cron/fire` | `cron.py:854` | Chronos managed-cron webhook from NAS | **Public bypass** + NAS JWT `Bearer` |
| `GET` | `/api/cron/blueprints` | `cron.py:975` | List cron job blueprints | Std `/api/*` |
| `POST` | `/api/cron/blueprints/instantiate` | `cron.py:994` | Instantiate cron blueprint into job | Std `/api/*` |

#### `dashboard_ui.py` & `desktop_plugins.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/dashboard/themes` | `dashboard_ui.py:53` | List dashboard themes | **Public** (`PUBLIC_API_PATHS`) |
| `PUT` | `/api/dashboard/theme` | `dashboard_ui.py:73` | Save active dashboard theme | Std `/api/*` |
| `GET` | `/api/dashboard/font` | `dashboard_ui.py:92` | Get active dashboard font | Std `/api/*` |
| `PUT` | `/api/dashboard/font` | `dashboard_ui.py:102` | Save active dashboard font | Std `/api/*` |
| `GET` | `/api/dashboard/plugins` | `dashboard_ui.py:111` | List discovered dashboard plugins | **Public** (`PUBLIC_API_PATHS`) |
| `GET` | `/api/dashboard/plugins/rescan` | `dashboard_ui.py:125` | Rescan dashboard plugins on disk | Std `/api/*` |
| `GET` | `/api/dashboard/plugins/hub` | `dashboard_ui.py:132` | List hub plugins | Std `/api/*` + `_require_token` |
| `GET` | `/api/dashboard/plugins/catalog` | `dashboard_ui.py:161` | Fetch plugin catalog | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/agent-plugins/install` | `dashboard_ui.py:202` | Install an agent plugin | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/agent-plugins/update-all` | `dashboard_ui.py:236` | Update all agent plugins | Std `/api/*` + `_require_token` |
| `GET` | `/api/dashboard/plugins/auto-update` | `dashboard_ui.py:253` | Get plugin auto-update setting | Std `/api/*` + `_require_token` |
| `PUT` | `/api/dashboard/plugins/auto-update` | `dashboard_ui.py:260` | Set plugin auto-update setting | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/agent-plugins/{name:path}/enable` | `dashboard_ui.py:271` | Enable an agent plugin | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/agent-plugins/{name:path}/disable` | `dashboard_ui.py:278` | Disable an agent plugin | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/agent-plugins/{name:path}/update` | `dashboard_ui.py:285` | Update a user agent plugin | Std `/api/*` + `_require_token` |
| `DELETE` | `/api/dashboard/agent-plugins/{name:path}` | `dashboard_ui.py:302` | Uninstall a user agent plugin | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/agent-plugins/activate` | `dashboard_ui.py:308` | Hot-load installed/enabled plugin | Std `/api/*` + `_require_token` |
| `PUT` | `/api/dashboard/plugin-providers` | `dashboard_ui.py:335` | Configure plugin provider settings | Std `/api/*` + `_require_token` |
| `POST` | `/api/dashboard/plugins/{name:path}/visibility` | `dashboard_ui.py:363` | Toggle dashboard plugin visibility | Std `/api/*` + `_require_token` |
| `GET` | `/dashboard-plugins/@{profile}/{plugin_name}/{file_path:path}` | `dashboard_ui.py:401` | Serve profile-scoped static plugin asset | **Public** |
| `GET` | `/dashboard-plugins/{plugin_name}/{file_path:path}` | `dashboard_ui.py:408` | Serve static plugin asset | **Public** |
| `GET` | `/api/desktop-plugins/root` | `desktop_plugins.py:115` | Desktop plugins root metadata (surface: `desktop_plugins`) | Std `/api/*` |
| `POST` | `/api/desktop-plugins/reconcile` | `desktop_plugins.py:120` | Reconcile desktop plugins state | Std `/api/*` |
| `GET` | `/api/desktop-plugins/list` | `desktop_plugins.py:128` | List desktop plugin files | Std `/api/*` |
| `GET` | `/api/desktop-plugins/read` | `desktop_plugins.py:133` | Read a desktop plugin file | Std `/api/*` |

#### `delegation.py` & `peer.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/delegation/routing` | `delegation.py:92` | Get delegation routing config | Std `/api/*` |
| `PUT` | `/api/delegation/backend` | `delegation.py:119` | Update delegation backend config | Std `/api/*` |
| `PUT` | `/api/delegation/backends/model_map` | `delegation.py:228` | Update delegation backend model map | Std `/api/*` |
| `PUT` | `/api/delegation/backends/profile_routes` | `delegation.py:250` | Update delegation profile routes | Std `/api/*` |
| `*` | `/api/peer/{path:path}` | `peer.py:277` | Peer-agent proxy (`GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS`) | **Peer Pass** (`Bearer <peer_pass>`) |

#### `files.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/media` | `files.py:558` | Serve local media file | Std `/api/*` (or `_file_tickets` in loopback) |
| `GET` | `/api/media/proxy` | `files.py:625` | Proxy remote media URL | Std `/api/*` + `_require_token` |
| `POST` | `/api/chat/image-upload` | `files.py:721` | Upload chat image attachment | Std `/api/*` |
| `GET` | `/api/files` | `files.py:769` | List managed files | Std `/api/*` |
| `GET` | `/api/files/read` | `files.py:827` | Read managed file contents | Std `/api/*` |
| `POST` | `/api/files/ticket` | `files.py:920` | Mint path-bound file ticket (`browser_files`) | Std `/api/*` |
| `GET` | `/api/files/download` | `files.py:967` | Download managed file | Std `/api/*` (loopback: `?token=` or `?ticket=`) |
| `GET/HEAD` | `/api/files/stream` | `files.py:987-988` | Stream managed media with Range | Std `/api/*` (loopback: `?ticket=`) |
| `POST` | `/api/files/upload` | `files.py:1035` | Multipart upload to managed files | Std `/api/*` |
| `POST` | `/api/files/upload-stream` | `files.py:1094` | Raw stream upload to managed files | Std `/api/*` |
| `POST` | `/api/files/mkdir` | `files.py:1115` | Create managed directory | Std `/api/*` |
| `DELETE` | `/api/files` | `files.py:1126` | Delete managed file/directory | Std `/api/*` |
| `GET` | `/api/fs/list` | `files.py:1174` | List filesystem directory | Std `/api/*` |
| `GET` | `/api/fs/read-text` | `files.py:1197` | Read text file from workspace/fs | Std `/api/*` |
| `POST` | `/api/fs/write-text` | `files.py:1250` | Write text file to workspace/fs | Std `/api/*` |
| `GET` | `/api/fs/read-data-url` | `files.py:1388` | Read file as base64 data URL | Std `/api/*` |
| `GET/HEAD` | `/api/fs/download` | `files.py:1559-1560` | Download workspace/fs file | Std `/api/*` (loopback: `?ticket=`) |
| `GET` | `/api/fs/git-root` | `files.py:1586` | Resolve git root for path | Std `/api/*` |
| `GET` | `/api/fs/default-cwd` | `files.py:1603` | Return default working directory | Std `/api/*` |

#### `gateway_connections.py` & `gateway_connections_reach.py` (surface: `gateway_connections`)
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/gateway-connections` | `gateway_connections.py:41` | List saved remote gateway connections | Std `/api/*` |
| `POST` | `/api/gateway-connections` | `gateway_connections.py:51` | Add/update saved gateway connection | Std `/api/*` |
| `DELETE` | `/api/gateway-connections/{connection_id}` | `gateway_connections.py:63` | Delete saved gateway connection | Std `/api/*` |
| `POST` | `/api/gateway-connections/launch-mode` | `gateway_connections.py:75` | Set gateway launch mode preference | Std `/api/*` |
| `POST` | `/api/gateway-connections/last-used` | `gateway_connections.py:80` | Record last-used gateway connection | Std `/api/*` |
| `POST` | `/api/gateway-connections/{connection_id}/primary` | `gateway_connections.py:85` | Set primary gateway connection | Std `/api/*` |
| `POST` | `/api/gateway-connections/{connection_id}/test` | `gateway_connections.py:90` | Probe/test saved gateway connection | Std `/api/*` |
| `GET` | `/api/gateway-connections/{connection_id}/oauth` | `gateway_connections_reach.py:73` | Get OAuth status for saved gateway | Std `/api/*` |
| `POST` | `/api/gateway-connections/{connection_id}/oauth/start` | `gateway_connections_reach.py:78` | Start OAuth for saved gateway | Std `/api/*` |
| `POST` | `/api/gateway-connections/{connection_id}/oauth/complete` | `gateway_connections_reach.py:91` | Complete OAuth for saved gateway | Std `/api/*` |
| `DELETE` | `/api/gateway-connections/{connection_id}/oauth` | `gateway_connections_reach.py:99` | Sign out of saved gateway OAuth | Std `/api/*` |
| `GET` | `/webapp/gateway-connections/oauth/callback` | `gateway_connections_reach.py:110` | OAuth callback for saved gateway | **Public** (`state` param verified) |
| `GET` | `/api/gateway-connections/{connection_id}/ssh` | `gateway_connections_reach.py:133` | Get SSH tunnel status for saved gateway | Std `/api/*` |
| `POST` | `/api/gateway-connections/{connection_id}/ssh` | `gateway_connections_reach.py:138` | Open SSH tunnel for saved gateway | Std `/api/*` |
| `DELETE` | `/api/gateway-connections/{connection_id}/ssh` | `gateway_connections_reach.py:143` | Disconnect SSH tunnel for saved gateway | Std `/api/*` |

#### `git.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/git/status` | `git.py:50` | Get git status for workspace | Std `/api/*` |
| `GET` | `/api/git/gh-auth` | `git.py:84` | Check `gh` CLI auth status | Std `/api/*` |
| `GET` | `/api/git/worktrees` | `git.py:110` | List git worktrees | Std `/api/*` |
| `GET` | `/api/git/branches` | `git.py:115` | List git branches | Std `/api/*` |
| `GET` | `/api/git/base-branches` | `git.py:120` | List base branches for PRs | Std `/api/*` |
| `GET` | `/api/git/review/list` | `git.py:125` | List changed files for review | Std `/api/*` |
| `GET` | `/api/git/review/diff` | `git.py:130` | Get diff for review | Std `/api/*` |
| `GET` | `/api/git/file-diff` | `git.py:141` | Get diff for a specific file | Std `/api/*` |
| `GET` | `/api/git/review/commit-context` | `git.py:149` | Get commit context for review | Std `/api/*` |
| `GET` | `/api/git/review/rev-parse` | `git.py:157` | Resolve git ref via `rev-parse` | Std `/api/*` |
| `GET` | `/api/git/review/ship-info` | `git.py:162` | Get branch/PR shipping info | Std `/api/*` |
| `POST` | `/api/git/review/pr-list` | `git.py:167` | List PRs via `gh` | Std `/api/*` |
| `POST` | `/api/git/review/stage` | `git.py:172` | Stage file(s) | Std `/api/*` |
| `POST` | `/api/git/review/unstage` | `git.py:177` | Unstage file(s) | Std `/api/*` |
| `POST` | `/api/git/review/revert` | `git.py:182` | Revert file changes | Std `/api/*` |
| `POST` | `/api/git/review/commit` | `git.py:187` | Create git commit | Std `/api/*` |
| `POST` | `/api/git/review/push` | `git.py:192` | Push branch to remote | Std `/api/*` |
| `POST` | `/api/git/review/create-pr` | `git.py:197` | Create GitHub PR | Std `/api/*` |
| `POST` | `/api/git/worktree/add` | `git.py:202` | Create git worktree | Std `/api/*` |
| `POST` | `/api/git/worktree/remove` | `git.py:212` | Remove git worktree | Std `/api/*` |
| `POST` | `/api/git/branch/switch` | `git.py:219` | Switch git branch | Std `/api/*` |

#### `local_models.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/local-models/status` | `local_models.py:545` | Get local llama.cpp runtime & model status | Std `/api/*` |
| `GET` | `/api/local-models/hardware` | `local_models.py:597` | Probe local CPU/GPU/VRAM hardware | Std `/api/*` |
| `GET` | `/api/local-models/catalog` | `local_models.py:676` | List curated local model catalog | Std `/api/*` |
| `POST` | `/api/local-models/runtime/install` | `local_models.py:722` | Install local inference runtime | Std `/api/*` |
| `POST` | `/api/local-models/download` | `local_models.py:768` | Download catalog local model | Std `/api/*` |
| `POST` | `/api/local-models/download/pause` | `local_models.py:785` | Pause local model download | Std `/api/*` |
| `POST` | `/api/local-models/download/resume` | `local_models.py:798` | Resume local model download | Std `/api/*` |
| `DELETE` | `/api/local-models/models/{model_id}` | `local_models.py:807` | Delete downloaded local model | Std `/api/*` |
| `POST` | `/api/local-models/quickstart` | `local_models.py:861` | Quickstart local model setup | Std `/api/*` |
| `POST` | `/api/local-models/server` | `local_models.py:929` | Start/stop/configure local model server | Std `/api/*` |
| `POST` | `/api/local-models/eject` | `local_models.py:946` | Unload active local model from VRAM | Std `/api/*` |
| `POST` | `/api/local-models/activate` | `local_models.py:964` | Activate local model as current model | Std `/api/*` |
| `GET` | `/api/local-models/jobs` | `local_models.py:991` | List local model download/install jobs | Std `/api/*` |
| `GET` | `/api/local-models/jobs/{job_id}` | `local_models.py:1001` | Get status of local model job | Std `/api/*` |
| `GET` | `/api/local-models/search` | `local_models.py:1011` | Search Hugging Face for GGUF models | Std `/api/*` |
| `GET` | `/api/local-models/search/files` | `local_models.py:1020` | List GGUF files in Hugging Face repo | Std `/api/*` |
| `POST` | `/api/local-models/download-browsed` | `local_models.py:1029` | Download searched Hugging Face GGUF | Std `/api/*` |
| `POST` | `/api/local-models/sideload` | `local_models.py:1052` | Register/sideload local GGUF file | Std `/api/*` |

#### `mcp.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/mcp/servers` | `mcp.py:94` | List configured MCP servers | Std `/api/*` |
| `POST` | `/api/mcp/servers` | `mcp.py:110` | Add an MCP server | Std `/api/*` |
| `PUT` | `/api/mcp/servers` | `mcp.py:160` | Update an MCP server | Std `/api/*` |
| `DELETE` | `/api/mcp/servers/{name}` | `mcp.py:183` | Delete an MCP server | Std `/api/*` |
| `POST` | `/api/mcp/servers/{name}/test` | `mcp.py:204` | Test connection to MCP server | Std `/api/*` |
| `POST` | `/api/mcp/servers/{name}/auth` | `mcp.py:254` | Start OAuth flow for MCP server | Std `/api/*` + `_require_token` |
| `GET` | `/api/mcp/oauth/flows/{flow_id}` | `mcp.py:312` | Poll MCP OAuth flow status | Std `/api/*` + `_require_token` |
| `DELETE` | `/api/mcp/oauth/flows/{flow_id}` | `mcp.py:324` | Cancel MCP OAuth flow | Std `/api/*` + `_require_token` |
| `GET` | `/api/mcp/oauth/callback/{server_name:path}` | `mcp.py:338` | Receive MCP OAuth redirect callback | **Public** (`expected_state` verified) |
| `PUT` | `/api/mcp/servers/{name}/enabled` | `mcp.py:371` | Enable/disable an MCP server | Std `/api/*` |
| `GET` | `/api/mcp/catalog` | `mcp.py:439` | List MCP server catalog | Std `/api/*` |
| `POST` | `/api/mcp/catalog/install` | `mcp.py:471` | Install MCP server from catalog | Std `/api/*` |

#### `memory_providers.py`, `messaging.py`, `messaging_relay.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/memory/providers/{name}/config` | `memory_providers.py:499` | Get memory provider config | Std `/api/*` |
| `POST` | `/api/memory/providers/{name}/setup` | `memory_providers.py:520` | Run setup for memory provider | Std `/api/*` |
| `PUT` | `/api/memory/providers/{name}/config` | `memory_providers.py:543` | Update memory provider config | Std `/api/*` |
| `POST` | `/api/messaging/whatsapp/onboarding/start` | `messaging.py:697` | Start WhatsApp QR/pairing onboarding | Std `/api/*` |
| `GET` | `/api/messaging/whatsapp/onboarding/{pairing_id}` | `messaging.py:747` | Poll WhatsApp onboarding status | Std `/api/*` |
| `POST` | `/api/messaging/whatsapp/onboarding/{pairing_id}/apply` | `messaging.py:756` | Apply WhatsApp pairing | Std `/api/*` |
| `DELETE` | `/api/messaging/whatsapp/onboarding/{pairing_id}` | `messaging.py:807` | Cancel WhatsApp onboarding | Std `/api/*` |
| `POST` | `/api/messaging/telegram/onboarding/start` | `messaging.py:872` | Start Telegram bot onboarding | Std `/api/*` |
| `GET` | `/api/messaging/telegram/onboarding/{pairing_id}` | `messaging.py:895` | Poll Telegram onboarding status | Std `/api/*` |
| `POST` | `/api/messaging/telegram/onboarding/{pairing_id}/apply` | `messaging.py:934` | Apply Telegram onboarding config | Std `/api/*` |
| `DELETE` | `/api/messaging/telegram/onboarding/{pairing_id}` | `messaging.py:974` | Cancel Telegram onboarding | Std `/api/*` |
| `GET` | `/api/messaging/platforms` | `messaging.py:984` | List messaging platforms & status | Std `/api/*` |
| `GET` | `/api/messaging/platforms/signature` | `messaging.py:1008` | Get hash of platform configs | Std `/api/*` |
| `POST` | `/api/messaging/catalog/{name}/install` | `messaging.py:1021` | Install messaging platform plugin | Std `/api/*` |
| `PUT` | `/api/messaging/platforms/{platform_id}` | `messaging.py:1076` | Save messaging platform config | Std `/api/*` |
| `POST` | `/api/messaging/platforms/{platform_id}/test` | `messaging.py:1333` | Test messaging platform connection | Std `/api/*` |
| `GET` | `/api/messaging/relay` | `messaging_relay.py:44` | Get messaging relay status & accounts | Std `/api/*` |
| `POST` | `/api/messaging/relay/{platform}/link` | `messaging_relay.py:50` | Start linking messaging relay account | Std `/api/*` |
| `GET` | `/api/messaging/relay/link/{code}` | `messaging_relay.py:56` | Poll relay link code status | Std `/api/*` |
| `DELETE` | `/api/messaging/relay/{platform}/accounts/{platform_user_id}` | `messaging_relay.py:61` | Unlink messaging relay account | Std `/api/*` |

#### `models.py` & `oauth.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/model/info` | `models.py:113` | Get active model & provider metadata | **Public** (`PUBLIC_API_PATHS`) |
| `GET` | `/api/model/options` | `models.py:161` | List available models across providers | Std `/api/*` |
| `GET` | `/api/model/recommended-default` | `models.py:199` | Get recommended default model | Std `/api/*` |
| `GET` | `/api/model/auxiliary` | `models.py:242` | Get auxiliary model config | Std `/api/*` |
| `GET` | `/api/model/moa` | `models.py:296` | Get Mixture-of-Agents (MoA) config | Std `/api/*` |
| `PUT` | `/api/model/moa` | `models.py:327` | Update MoA config | Std `/api/*` |
| `POST` | `/api/model/set` | `models.py:400` | Set active main/auxiliary model | Std `/api/*` |
| `GET` | `/api/providers/oauth` | `oauth.py:718` | List OAuth-capable providers & status | Std `/api/*` |
| `DELETE` | `/api/providers/oauth/{provider_id}` | `oauth.py:774` | Disconnect OAuth provider | Std `/api/*` + `_require_token` |
| `POST` | `/api/providers/oauth/{provider_id}/start` | `oauth.py:841` | Start OAuth flow for model provider | Std `/api/*` + `_require_token` |
| `POST` | `/api/providers/oauth/{provider_id}/submit` | `oauth.py:896` | Submit OAuth callback/device code | Std `/api/*` + `_require_token` |
| `GET` | `/api/providers/oauth/{provider_id}/poll/{session_id}` | `oauth.py:921` | Poll OAuth flow session | Std `/api/*` |
| `GET` | `/api/providers/oauth/nous/handoff` | `oauth.py:956` | Get Nous OAuth handoff state | Std `/api/*` + `_require_token` |
| `DELETE` | `/api/providers/oauth/sessions/{session_id}` | `oauth.py:975` | Cancel OAuth flow session | Std `/api/*` + `_require_token` |

#### `ops.py` & `transfer.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/pairing` | `ops.py:84` | List paired/pending messaging users | Std `/api/*` |
| `POST` | `/api/pairing/approve` | `ops.py:91` | Approve a pairing request | Std `/api/*` |
| `POST` | `/api/pairing/revoke` | `ops.py:120` | Revoke a paired user | Std `/api/*` |
| `POST` | `/api/pairing/clear-pending` | `ops.py:131` | Clear pending pairing requests | Std `/api/*` |
| `GET` | `/api/webhooks` | `ops.py:159` | List configured webhooks | Std `/api/*` |
| `POST` | `/api/webhooks/enable` | `ops.py:177` | Enable webhooks globally | Std `/api/*` |
| `POST` | `/api/webhooks` | `ops.py:207` | Create/update a webhook | Std `/api/*` |
| `DELETE` | `/api/webhooks/{name}` | `ops.py:272` | Delete a webhook | Std `/api/*` |
| `PUT` | `/api/webhooks/{name}/enabled` | `ops.py:288` | Enable/disable a webhook | Std `/api/*` |
| `POST` | `/api/gateway/start` | `ops.py:310` | Start gateway service | Std `/api/*` |
| `POST` | `/api/gateway/stop` | `ops.py:323` | Stop gateway service | Std `/api/*` |
| `GET` | `/api/credentials/pool` | `ops.py:365` | List credential pool entries | Std `/api/*` |
| `POST` | `/api/credentials/pool` | `ops.py:394` | Add credential to pool | Std `/api/*` |
| `DELETE` | `/api/credentials/pool/{provider}/{index}` | `ops.py:456` | Remove credential from pool | Std `/api/*` |
| `GET` | `/api/memory` | `ops.py:516` | Get memory store summary/contents | Std `/api/*` |
| `PUT` | `/api/memory/provider` | `ops.py:532` | Switch active memory provider | Std `/api/*` |
| `POST` | `/api/memory/reset` | `ops.py:553` | Reset memory store | Std `/api/*` |
| `POST` | `/api/ops/doctor` | `ops.py:581` | Run `hermes doctor` diagnostics | Std `/api/*` |
| `POST` | `/api/ops/security-audit` | `ops.py:587` | Run `hermes security-audit` | Std `/api/*` |
| `POST` | `/api/ops/backup` | `ops.py:601` | Create profile/state backup archive | Std `/api/*` |
| `GET` | `/api/ops/backup/download` | `ops.py:636` | Download created backup archive | Std `/api/*` |
| `POST` | `/api/ops/import` | `ops.py:660` | Import backup from server path | Std `/api/*` |
| `POST` | `/api/ops/import-upload` | `ops.py:679` | Import uploaded backup archive | Std `/api/*` |
| `GET` | `/api/ops/hooks` | `ops.py:704` | List lifecycle hooks | Std `/api/*` |
| `POST` | `/api/ops/hooks` | `ops.py:753` | Add/update lifecycle hook | Std `/api/*` |
| `DELETE` | `/api/ops/hooks` | `ops.py:804` | Delete lifecycle hook | Std `/api/*` |
| `GET` | `/api/ops/checkpoints` | `ops.py:839` | List filesystem checkpoints | Std `/api/*` |
| `POST` | `/api/ops/checkpoints/prune` | `ops.py:869` | Prune old checkpoints | Std `/api/*` |
| `GET` | `/api/ops/backup/chunk` | `transfer.py:83` | Download backup chunk | Std `/api/*` |
| `POST` | `/api/ops/transfer/chunk` | `transfer.py:126` | Upload transfer chunk | Std `/api/*` |
| `POST` | `/api/ops/transfer/restore` | `transfer.py:154` | Restore from transferred chunks | Std `/api/*` |

#### `profiles.py` & `sessions.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/api/profiles/sessions` | `profiles.py:397` | List sessions across profiles | Std `/api/*` |
| `GET` | `/api/profiles/sessions/sidebar` | `profiles.py:469` | Get sidebar session tree across profiles | Std `/api/*` |
| `GET` | `/api/profiles/projects/tree` | `profiles.py:669` | Get projects tree across profiles | Std `/api/*` |
| `POST` | `/api/profiles/sessions/pull-requests` | `profiles.py:722` | Fetch PR status for profile sessions | Std `/api/*` |
| `GET` | `/api/profiles` | `profiles.py:760` | List profiles | Std `/api/*` |
| `POST` | `/api/profiles` | `profiles.py:765` | Create a new profile | Std `/api/*` |
| `GET` | `/api/profiles/active` | `profiles.py:812` | Get active/default profile | Std `/api/*` |
| `POST` | `/api/profiles/active` | `profiles.py:833` | Switch active/default profile | Std `/api/*` |
| `GET` | `/api/profiles/{name}/setup-command` | `profiles.py:844` | Get CLI setup command for profile | Std `/api/*` |
| `POST` | `/api/profiles/{name}/open-terminal` | `profiles.py:865` | Open OS terminal in profile | Std `/api/*` |
| `PATCH` | `/api/profiles/{name}` | `profiles.py:887` | Rename/update profile | Std `/api/*` |
| `DELETE` | `/api/profiles/{name}` | `profiles.py:906` | Delete profile | Std `/api/*` |
| `GET` | `/api/profiles/{name}/soul` | `profiles.py:927` | Read profile `SOUL.md` | Std `/api/*` |
| `PUT` | `/api/profiles/{name}/soul` | `profiles.py:942` | Update profile `SOUL.md` | Std `/api/*` |
| `PUT` | `/api/profiles/{name}/description` | `profiles.py:964` | Update profile description | Std `/api/*` |
| `PUT` | `/api/profiles/{name}/model` | `profiles.py:978` | Set profile default model | Std `/api/*` |
| `POST` | `/api/profiles/{name}/describe-auto` | `profiles.py:994` | Auto-generate profile description | Std `/api/*` |
| `POST` | `/api/profiles/{name}/export` | `profiles.py:1025` | Export profile archive | Std `/api/*` |
| `POST` | `/api/profiles/import` | `profiles.py:1043` | Import profile archive | Std `/api/*` |
| `GET` | `/api/profiles/{name}/desktop-overlay` | `profiles.py:1072` | Get desktop overlay metadata for profile | Std `/api/*` |
| `GET` | `/api/sessions` | `sessions.py:205` | List sessions | Std `/api/*` |
| `GET` | `/api/sessions/search` | `sessions.py:314` | Full-text search sessions | Std `/api/*` |
| `POST` | `/api/sessions/bulk-delete` | `sessions.py:499` | Bulk delete sessions | Std `/api/*` |
| `POST` | `/api/sessions/import` | `sessions.py:536` | Import sessions | Std `/api/*` |
| `GET` | `/api/sessions/empty/count` | `sessions.py:555` | Count empty sessions | Std `/api/*` |
| `DELETE` | `/api/sessions/empty` | `sessions.py:563` | Delete empty sessions | Std `/api/*` |
| `GET` | `/api/sessions/stats` | `sessions.py:589` | Get session DB stats | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}` | `sessions.py:613` | Get session metadata | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}/mutation-snapshot` | `sessions.py:640` | Get session mutation snapshot | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}/latest-descendant` | `sessions.py:659` | Get latest descendant/forked session | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}/messages` | `sessions.py:803` | Get session messages | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}/timeline` | `sessions.py:866` | Get session event timeline | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}/messages/around` | `sessions.py:891` | Get messages around sequence/ID | Std `/api/*` |
| `DELETE` | `/api/sessions/{session_id}` | `sessions.py:916` | Delete a session | Std `/api/*` |
| `POST` | `/api/sessions/owner-backfill` | `sessions.py:959` | Backfill session ownership metadata | Std `/api/*` |
| `PATCH` | `/api/sessions/{session_id}` | `sessions.py:995` | Update session metadata | Std `/api/*` |
| `GET` | `/api/sessions/{session_id}/export` | `sessions.py:1010` | Export session (JSON/MD/HTML) | Std `/api/*` |
| `POST` | `/api/sessions/prune` | `sessions.py:1045` | Prune old sessions | Std `/api/*` |

#### `skills.py`, `status.py`, `tools.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `POST` | `/api/skills/hub/install` | `skills.py:96` | Install skill from hub | Std `/api/*` |
| `POST` | `/api/skills/hub/uninstall` | `skills.py:106` | Uninstall hub skill | Std `/api/*` |
| `POST` | `/api/skills/hub/update` | `skills.py:116` | Update hub skill | Std `/api/*` |
| `GET` | `/api/skills/hub/updates` | `skills.py:124` | Check hub skill updates | Std `/api/*` |
| `GET` | `/api/skills/hub/official` | `skills.py:141` | List official hub skills | Std `/api/*` |
| `GET` | `/api/skills/hub/sources` | `skills.py:165` | List skill hub sources | Std `/api/*` |
| `GET` | `/api/skills/hub/search` | `skills.py:203` | Search skills hub | Std `/api/*` |
| `GET` | `/api/skills/hub/preview` | `skills.py:245` | Preview a hub skill | Std `/api/*` |
| `GET` | `/api/skills/hub/scan` | `skills.py:283` | Security-scan a hub skill | Std `/api/*` |
| `GET` | `/api/skills` | `skills.py:360` | List installed skills | Std `/api/*` |
| `PUT` | `/api/skills/lock` | `skills.py:412` | Lock/unlock a skill | Std `/api/*` |
| `PUT` | `/api/skills/toggle` | `skills.py:435` | Enable/disable a skill | Std `/api/*` |
| `GET` | `/api/skills/content` | `skills.py:453` | Read skill file content | Std `/api/*` |
| `POST` | `/api/skills` | `skills.py:474` | Create a new skill | Std `/api/*` |
| `PUT` | `/api/skills/content` | `skills.py:489` | Update skill file content | Std `/api/*` |
| `GET` | `/api/ssh/ownership` | `status.py:114` | Verify SSH ownership nonce | Std `/api/*` + `_require_token` |
| `GET` | `/api/health` | `status.py:124` | Lightweight liveness probe | **Public** (`PUBLIC_API_PATHS`) |
| `GET` | `/api/host/identity` | `status.py:138` | Return host PID/role/SPA identity | Std `/api/*` + `_require_token` |
| `GET` | `/api/health/idle` | `status.py:167` | Idle-exit diagnostic proof | Std `/api/*` + `_require_token` |
| `POST` | `/api/health/retirement` | `status.py:177` | Backend retirement fence | Std `/api/*` + `_require_token` |
| `GET` | `/api/status` | `status.py:591` | Machine & gateway status (redacted if unverified) | **Public** (`PUBLIC_API_PATHS`) |
| `GET` | `/api/system/stats` | `status.py:720` | System CPU/RAM/disk stats | Std `/api/*` |
| `GET` | `/api/curator` | `status.py:780` | Get memory curator status | Std `/api/*` |
| `PUT` | `/api/curator/paused` | `status.py:800` | Pause/resume memory curator | Std `/api/*` |
| `POST` | `/api/curator/run` | `status.py:819` | Trigger memory curator run | Std `/api/*` |
| `GET` | `/api/learning/graph` | `status.py:828` | Get learning graph | Std `/api/*` |
| `GET` | `/api/learning/node` | `status.py:855` | Get learning graph node | Std `/api/*` |
| `DELETE` | `/api/learning/node` | `status.py:862` | Delete learning graph node | Std `/api/*` |
| `PUT` | `/api/learning/node` | `status.py:873` | Update learning graph node | Std `/api/*` |
| `GET` | `/api/portal` | `status.py:884` | Nous Portal auth & Tool Gateway routing status | Std `/api/*` |
| `GET` | `/api/cloud/agents` | `status.py:891` | List Nous Hermes Cloud agents | Std `/api/*` |
| `POST` | `/api/ops/prompt-size` | `status.py:945` | Measure prompt size | Std `/api/*` |
| `POST` | `/api/ops/dump` | `status.py:950` | Dump debug state | Std `/api/*` |
| `POST` | `/api/ops/config-migrate` | `status.py:955` | Run config migration | Std `/api/*` |
| `POST` | `/api/ops/debug-share` | `status.py:960` | Generate debug share bundle | Std `/api/*` |
| `GET` | `/api/tools/toolsets` | `tools.py:224` | List toolsets | Std `/api/*` |
| `PUT` | `/api/tools/toolsets/{name}` | `tools.py:274` | Enable/disable toolset | Std `/api/*` |
| `GET` | `/api/tools/toolsets/{name}/config` | `tools.py:338` | Get toolset config | Std `/api/*` |
| `GET` | `/api/tools/toolsets/{name}/models` | `tools.py:424` | List toolset models | Std `/api/*` |
| `PUT` | `/api/tools/toolsets/{name}/model` | `tools.py:464` | Set toolset model | Std `/api/*` |
| `PUT` | `/api/tools/toolsets/{name}/provider` | `tools.py:496` | Set toolset provider | Std `/api/*` |
| `PUT` | `/api/tools/toolsets/{name}/env` | `tools.py:581` | Set toolset `.env` keys | Std `/api/*` |
| `POST` | `/api/tools/toolsets/{name}/post-setup` | `tools.py:621` | Run toolset post-setup | Std `/api/*` |
| `GET` | `/api/tools/terminal/backends` | `tools.py:645` | List terminal backends | Std `/api/*` |
| `PUT` | `/api/tools/terminal/backend` | `tools.py:672` | Set terminal backend | Std `/api/*` |
| `GET` | `/api/tools/computer-use/status` | `tools.py:696` | Get computer-use permissions status | Std `/api/*` |
| `POST` | `/api/tools/computer-use/permissions/grant` | `tools.py:705` | Grant computer-use permissions | Std `/api/*` |

#### `webapp.py`, `webapp_access.py`, `webapp_relay_proxy.py`
| Method | Path | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `WS` | `/api/host-terminal` | `webapp.py:41` | Host terminal PTY WebSocket | WS gate (`HOST_TERMINAL_SOCKET` ticket + authenticated Webapp) |
| `POST` | `/api/webapp/window-ticket` | `webapp.py:155` | Mint child-window handoff ticket | Std `/api/*` |
| `POST` | `/api/webapp/socket-ticket` | `webapp.py:228` | Mint 30s single-use WS ticket | Std `/api/*` |
| `POST` | `/webapp/window-session` | `webapp.py:254` | Exchange `X-Hermes-Window-Ticket` for session token | Single-use window ticket |
| `GET` | `/webapp/launch` | `webapp.py:338` | Private Webapp launch handoff page | Private Webapp mode (`_require_private_webapp`) |
| `GET` | `/webapp/window` | `webapp.py:403` | Private Webapp child-window handoff page | Private Webapp mode (`_require_private_webapp`) |
| `GET` | `/api/webapp-access/status` | `webapp_access.py:172` | Get Webapp remote access status (surface: `web_access`) | Std `/api/*` |
| `POST` | `/api/webapp-access/start` | `webapp_access.py:198` | Start Webapp remote access | Std `/api/*` |
| `POST` | `/api/webapp-access/stop` | `webapp_access.py:238` | Stop Webapp remote access | Std `/api/*` |
| `POST` | `/api/webapp-access/restart` | `webapp_access.py:252` | Restart Webapp remote access | Std `/api/*` |
| `*` | `/api/relay/{connection_id}/{path:path}` | `webapp_relay_proxy.py:189` | Proxy HTTP to saved gateway (`GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS`) | Std `/api/*` (replaces creds with saved gateway cred) |
| `WS` | `/api/relay/{connection_id}/{path:path}` | `webapp_relay_proxy.py:293` | Proxy WebSocket to saved gateway | `?relay_ticket=` (from `/api/webapp/socket-ticket?socket=relay`) |

---

### 1B. Gateway API Server Routes (`gateway/platforms/api_server*.py`) — `VERIFIED`

- **WebSocket routes**: `NOT FOUND` (none in `gateway/platforms/api_server*.py`).
- **Profile prefixing**: Every route in `_http_route_table()` is registered at both `<path>` and `/p/{profile}<path>` (`api_server.py:3932-3934`), plus catch-all `* /p/{profile}/{tail:.*}` (`api_server.py:3937`).

| Method | Path (also `/p/{profile}<path>`) | File:Line | Purpose | Auth |
|---|---|---|---|---|
| `GET` | `/health` | `api_server.py:1549` | Simple health check | None |
| `GET` | `/health/detailed` | `api_server.py:1550` | Gateway readiness, platforms, metrics, PID | `Bearer API_SERVER_KEY` |
| `GET` | `/v1/health` | `api_server.py:1551` | Simple health check alias | None |
| `GET` | `/v1/models` | `api_server.py:1552` | List advertised model & `model_routes` | `Bearer API_SERVER_KEY` |
| `GET` | `/api/model/options` | `api_server.py:1553` | List provider/model picker catalog | `Bearer API_SERVER_KEY` |
| `GET` | `/v1/capabilities` | `api_server.py:1554` | Machine-readable API surface & flags | `Bearer API_SERVER_KEY` |
| `GET` | `/v1/skills` | `api_server.py:1555` | List installed skills | `Bearer API_SERVER_KEY` |
| `GET` | `/v1/toolsets` | `api_server.py:1556` | List toolsets and expanded tool names | `Bearer API_SERVER_KEY` |
| `GET` | `/api/sessions` | `api_server.py:1557` | List persisted Hermes sessions | `Bearer API_SERVER_KEY` |
| `POST` | `/api/sessions` | `api_server.py:1558` | Create empty session (or canonical Bot Chat) | `Bearer API_SERVER_KEY` |
| `GET` | `/api/sessions/{session_id}` | `api_server.py:1559` | Get session metadata | `Bearer API_SERVER_KEY` |
| `PATCH` | `/api/sessions/{session_id}` | `api_server.py:1560` | Update session title/flags | `Bearer API_SERVER_KEY` |
| `DELETE` | `/api/sessions/{session_id}` | `api_server.py:1561` | Delete session, routing & unheld images | `Bearer API_SERVER_KEY` |
| `GET` | `/api/sessions/{session_id}/messages` | `api_server.py:1562` | Paginated transcript messages | `Bearer API_SERVER_KEY` |
| `POST` | `/api/sessions/{session_id}/fork` | `api_server.py:1563` | Fork/branch a session | `Bearer API_SERVER_KEY` |
| `POST` | `/api/sessions/{session_id}/chat` | `api_server.py:1564` | Synchronous agent turn on session | `Bearer API_SERVER_KEY` |
| `POST` | `/api/sessions/{session_id}/chat/stream` | `api_server.py:1565` | SSE-streamed agent turn on session | `Bearer API_SERVER_KEY` |
| `POST` | `/api/sessions/{session_id}/model` | `api_server.py:1566` | Persist browser model lock on session | `Bearer API_SERVER_KEY` |
| `POST` | `/v1/chat/completions` | `api_server.py:1567` | OpenAI-compatible Chat Completions (sync/SSE) | `Bearer API_SERVER_KEY` |
| `POST` | `/v1/responses` | `api_server.py:1568` | OpenAI-compatible Responses API (sync/SSE) | `Bearer API_SERVER_KEY` |
| `GET` | `/v1/responses/{response_id}` | `api_server.py:1569` | Retrieve stored response | `Bearer API_SERVER_KEY` |
| `DELETE` | `/v1/responses/{response_id}` | `api_server.py:1570` | Delete stored response | `Bearer API_SERVER_KEY` |
| `POST` | `/api/platforms/{platform}/events` | `api_server.py:1573` | Inbound HTTP event callback for adapter | Adapter `verify_http_event_request` |
| `GET` | `/api/jobs` | `api_server.py:1574` | List cron jobs | `Bearer API_SERVER_KEY` |
| `POST` | `/api/jobs` | `api_server.py:1575` | Create cron job | `Bearer API_SERVER_KEY` |
| `GET` | `/api/jobs/{job_id}` | `api_server.py:1576` | Get single cron job | `Bearer API_SERVER_KEY` |
| `PATCH` | `/api/jobs/{job_id}` | `api_server.py:1577` | Update cron job | `Bearer API_SERVER_KEY` |
| `DELETE` | `/api/jobs/{job_id}` | `api_server.py:1578` | Delete cron job | `Bearer API_SERVER_KEY` |
| `POST` | `/api/jobs/{job_id}/pause` | `api_server.py:1579` | Pause cron job | `Bearer API_SERVER_KEY` |
| `POST` | `/api/jobs/{job_id}/resume` | `api_server.py:1580` | Resume paused cron job | `Bearer API_SERVER_KEY` |
| `POST` | `/api/jobs/{job_id}/run` | `api_server.py:1581` | Trigger immediate cron job execution | `Bearer API_SERVER_KEY` |
| `POST` | `/v1/room-members/invitations` | `api_server_room_grants.py:89` | Mint short-lived room/profile grant | `Bearer API_SERVER_KEY` |
| `GET` | `/v1/room-members/capabilities` | `api_server_room_grants.py:90` | Live room capability catalog | `HermesRoom` grant (`status`) |
| `POST` | `/v1/room-members/grants/refresh` | `api_server_room_grants.py:91` | Refresh dispatch-capable room grant | `HermesRoom` grant (`dispatch`) |
| `POST` | `/v1/room-members/grants/revoke` | `api_server_room_grants.py:92` | Revoke authenticating room grant | `HermesRoom` grant (`status`) |
| `POST` | `/v1/room-members/runs/close` | `api_server_room_grants.py:93` | Find/close room turn idempotency key | `HermesRoom` grant (`stop`) |
| `POST` | `/v1/runs` | `api_server_runs.py:313` | Submit background agent run | `API_SERVER_KEY` or `HermesRoom` (`dispatch`) |
| `GET` | `/v1/runs/{run_id}` | `api_server_runs.py:313` | Poll run status (owner-scoped) | `API_SERVER_KEY` or `HermesRoom` (`status`) |
| `GET` | `/v1/runs/{run_id}/events` | `api_server_runs.py:314` | Stream SSE lifecycle events for run | `API_SERVER_KEY` or `HermesRoom` (`status`) |
| `POST` | `/v1/runs/{run_id}/approval` | `api_server_runs.py:315` | Resolve pending tool approval | `API_SERVER_KEY` or `HermesRoom` (`approve`) |
| `POST` | `/v1/runs/{run_id}/clarify` | `api_server_runs.py:316` | Respond to pending clarification | `API_SERVER_KEY` or `HermesRoom` (`approve`) |
| `POST` | `/v1/runs/{run_id}/steer` | `api_server_runs.py:317` | Inject guidance into running agent | `Bearer API_SERVER_KEY` ONLY |
| `POST` | `/v1/runs/{run_id}/resolve-unknown` | `api_server_runs.py:318` | Acknowledge lost owner epoch | `API_SERVER_KEY` or `HermesRoom` (`stop`) |
| `POST` | `/v1/runs/{run_id}/stop` | `api_server_runs.py:319` | Interrupt/stop running agent | `API_SERVER_KEY` or `HermesRoom` (`stop`) |
| `POST` | `/api/cron/fire` | `api_server.py:1586` | Chronos fire webhook (if `_CRON_AVAILABLE`) | NAS-minted JWT (`Bearer`) |
| `*` | `/p/{profile}/{tail:.*}` | `api_server.py:3937` | Secondary profile ingress | Delegated to target platform adapter |

---

## 2. Kanban — `VERIFIED`

- **Implementation & Storage** (`hermes_cli/kanban_db.py:1-12`):
  - SQLite DB shared across profiles: `<root>/kanban.db` (`default` board) or `<root>/kanban/boards/<slug>/` (`hermes_cli/kanban_db.py:1-4`).
  - Snippet (`hermes_cli/kanban_db.py:1-2`): `"""SQLite-backed Kanban board shared across profiles (the cross-profile coordination primitive).`
  - Tables: `tasks, task_links, task_comments, task_events, task_runs, attachments, notify subs` (`kanban_db.py:12`).
- **Dashboard HTTP Routes** (`plugins/kanban/dashboard/plugin_api.py`, mounted at `/api/plugins/kanban/`):
  - **List / Read**: `GET /api/plugins/kanban/board` (`:357`), `GET /api/plugins/kanban/tasks/{task_id}` (`:377`), `GET /api/plugins/kanban/boards` (`:1409`).
  - **Create**: `POST /api/plugins/kanban/tasks` (`:433`), `POST /api/plugins/kanban/boards` (`:1438`).
  - **Move / Update / Delete**: `PATCH /api/plugins/kanban/tasks/{task_id}` (`:690`, updates `status`, `assignee`, `priority`, `title`, `body`), `POST /api/plugins/kanban/tasks/bulk` (`:856`), `DELETE /api/plugins/kanban/tasks/{task_id}` (`:717`), `PATCH/DELETE /api/plugins/kanban/boards/{slug}` (`:1455, :1478`), `POST /api/plugins/kanban/boards/{slug}/switch` (`:1532`).
- **CLI Commands** (`hermes_cli/kanban_parser.py:152-477`):
  - `hermes kanban [--board <slug>] <action>`: `create`, `list`, `show`, `assign`, `edit`, `complete`, `block`, `unblock`, `request-review`, `request-changes`, `reopen-review`, `promote`, `archive`, `boards`.
- **Agent Tools** (`tools/kanban_tools.py:1-89`, `tools/kanban_tools_schemas.py`):
  - Enabled when `HERMES_KANBAN_TASK` is set or profile enables `kanban` toolset: `kanban_create`, `kanban_list`, `kanban_show`, `kanban_complete`, `kanban_block`, `kanban_unblock`, `kanban_request_review`, `kanban_request_changes`, `kanban_schedule`, `kanban_comment`, `kanban_link`.
- **Remote Frontend Callable?**: **Yes**, via `/api/plugins/kanban/*` on the dashboard server using `X-Hermes-Session-Token` / `Authorization: Bearer <HERMES_DASHBOARD_SESSION_TOKEN>` (loopback) or OAuth session cookie / Bearer (remote gated mode).

---

## 3. Skills — `VERIFIED`

- **File Format & Folder**:
  - Per-profile under `get_skills_dir()` -> `get_hermes_home() / "skills"` (`hermes_constants.py:1407-1409`), e.g. `<HERMES_HOME>/skills/<skill-name>/SKILL.md` (or `<category>/<skill-name>/SKILL.md`), with optional `references/`, `templates/`, `assets/`, `scripts/` (`agent/skill_utils.py:36`).
- **YAML Frontmatter (`name`, `description`) Compatibility**: **Yes, fully compatible.**
  - `agent/skill_utils.py:71-91` (`parse_frontmatter`) parses YAML `--- ... ---`.
  - `tools/skill_manager_tool.py:160-162`: `for field in ("name", "description"): if field not in parsed: return f"Frontmatter must include '{field}' field."` (`MAX_DESCRIPTION_LENGTH = 1024`, line 107).
- **How Agent Loads Them**:
  - `build_skills_system_prompt()` (`agent/prompt_builder.py:1242-1275`) injects a compact `## Skills` index into the system prompt; full content/support files are loaded on demand via `skill_view` / `skills_list` (`tools/skills_tool.py`, `agent/skill_commands.py:170-173`).
- **API & CLI per Profile**:
  - **Dashboard API** (`hermes_cli/web_routers/skills.py`, accepts `?profile=<name>` or `body.profile`):
    - List: `GET /api/skills` (`:360`)
    - Read: `GET /api/skills/content` (`:453`)
    - Create: `POST /api/skills` (`:474`)
    - Edit: `PUT /api/skills/content` (`:489`)
    - Toggle/Lock: `PUT /api/skills/toggle` (`:435`), `PUT /api/skills/lock` (`:412`)
    - Hub uninstall: `POST /api/skills/hub/uninstall` (`:106`).
    - **Local skill HTTP `DELETE` route**: `NOT FOUND` in `web_routers/skills.py` (local skill deletion is only via agent tool `skill_manage(action="delete")` at `tools/skill_manager_tool.py:580, 749` or filesystem).
  - **Gateway API**: `GET /v1/skills` (`api_server.py:1555`) is read-only (list only).
  - **CLI** (`hermes_cli/subcommands/skills.py:20-92`): `hermes [-p <profile>] skills list|install|inspect|search|browse|check|update|audit|uninstall|reset` (`create`/`edit` subcommands `NOT FOUND` in CLI).
- **Remote Frontend Callable?**: **Yes**, via dashboard `/api/skills*` (session token / OAuth cookie) or Gateway `GET /v1/skills` (`Bearer API_SERVER_KEY`).

---

## 4. MCP — `VERIFIED`

- **Per-Profile Configuration**:
  - Stored in each profile's `<HERMES_HOME>/config.yaml` (`hermes_constants.py:1402-1404`) under `mcp_servers:` (`hermes_cli/mcp_config.py:210-244`).
  - **Fields** (`hermes_cli/web_models.py:367-383`, `mcp_config.py:218-225`):
    - Stdio: `command`, `args`, `env`
    - Remote HTTP/SSE: `url`, `auth` (`"none" | "oauth" | "header"`), `headers` / `bearer_token` (saved to profile `.env` via `_save_bearer_auth_token`, `web_routers/mcp.py:135-136`)
    - Common: `enabled`, `tools.include`, `tools.exclude`.
- **Adding Without Restarting Hermes**: **Yes.**
  - **CLI**: `_check_config_mcp_changes()` (`hermes_cli/cli_info_mixin.py:953-980`) polls `config.yaml` when `mcp.auto_reload_on_config_change` is `True` (default `True`, `config_defaults.py:527-532`), or user runs `/reload mcp` (`cli_reload_command.py:1-26`).
  - **Gateway**: Runs periodic `"MCP config reconcile"` (`gateway/run.py:4240, 4279`), `/reload mcp` (`gateway/slash_commands.py:1176`), and `reload.mcp` RPC (`gateway/session_ancillary.py:321-370`) -> `reconcile_mcp_servers_with_config()` (`tools/mcp/discovery.py:672`).
- **CLI & API**:
  - **CLI** (`hermes_cli/subcommands/mcp.py:19-66`): `hermes [-p <profile>] mcp add|remove|list|test|configure|login|reauth|catalog|install`.
  - **Dashboard API** (`hermes_cli/web_routers/mcp.py`): CRUD/test/auth/toggle/catalog at `/api/mcp/*` (accepts `?profile=` or `body.profile`).
- **Remote Frontend Callable?**: **Yes**, via `/api/mcp/*` on the dashboard server using `X-Hermes-Session-Token` / `Authorization: Bearer <HERMES_DASHBOARD_SESSION_TOKEN>` (loopback) or OAuth session cookie / Bearer (remote gated mode).

---

## 5. Multiple Agents (Delegation & Group/Multi-Profile Conversations) — `VERIFIED`

- **Delegation / Subagents**:
  - **Agent tool**: `delegate_task` (`tools/delegate_task_tool.py:1-86`, backed by `agent/subagents/spawn.py`). Spawns isolated subagent(s) with own conversation, terminal, and toolset, returning final summary (`delegate_task_tool.py:62-64`); supports parallel tasks, `group` batching, and `max_spawn_depth`.
  - **Dashboard API** (`hermes_cli/web_routers/delegation.py:92-250`): Configures delegation routing (`GET /api/delegation/routing`, `PUT /api/delegation/backend`, `PUT /api/delegation/backends/model_map`, `PUT /api/delegation/backends/profile_routes`). Direct HTTP endpoint to spawn a subagent: `NOT FOUND`.
- **Built-in Group / Multi-Profile Conversation**:
  - **Gateway-hosted Bot Mode Rooms**: `gateway/hosted_rooms.py:1-70` (SQLite `state.db`/`shared-state.db`), `gateway/hosted_room_driver.py`, `gateway/hosted_room_discussion.py`, `gateway/hosted_room_router.py`, `gateway/platforms/api_server_room_dispatch.py`, `api_server_room_grants.py`.
    - Creates canonical hidden session `Group: <room_id>` per member/profile (`api_server_room_dispatch.py:20-31`).
    - Dispatch & room-member endpoints require a signed `HermesRoom` grant token (`api_server_room_dispatch.py:64-70`).
  - **Cloud Peer Proxy (`hermes_cli/web_routers/peer.py:1-60, 277`)**: `/api/peer/{path:path}` forwards agent-to-agent requests (`hermes peer`) to gateway `api_server` (e.g. `/api/sessions/*/chat`, `/v1/runs`), gated by a short-lived `peer_pass` bearer token (`agents:message` / `agents:control` scopes).
- **Remote Frontend Callable?**:
  - `/api/delegation/*` (routing config): **Yes**, dashboard auth (`X-Hermes-Session-Token` / OAuth cookie).
  - Subagent spawn (`delegate_task`): **No direct HTTP endpoint**; triggered during an agent turn (which a remote frontend can start via `POST /api/sessions/{id}/chat` or `POST /v1/runs` with `API_SERVER_KEY`).
  - `/api/peer/*`: **Yes** for peer agents with a `peer_pass` bearer token (`dashboard_auth/peer_pass.py`).
  - Room dispatch/grants (`/v1/room-members/*`, `/v1/runs*` room mode): Requires signed `HermesRoom` grant (room authority), not a standard dashboard user token.

---

## 6. Summary: Remote Frontend vs. Local CLI

| Feature | Remote Frontend Callable? | Auth / Key Required | Local-CLI-Only Parts |
|---|---|---|---|
| **Dashboard API (`web_routers/*`)** | **Yes** (if bound non-loopback or via `dashboard.public_url` + trusted origin) | **Gated mode**: OAuth session cookie or `Bearer <access_token>` (or `X-Hermes-Session-Token` if configured). **Loopback**: `X-Hermes-Session-Token` / `Bearer <HERMES_DASHBOARD_SESSION_TOKEN>` | `Native HTTP` (`X-Hermes-Gateway-Ticket`) is loopback-only (`no Origin`) |
| **Gateway API (`api_server*.py`)** | **Yes** (if `API_SERVER_HOST` exposed & `API_SERVER_CORS_ORIGINS` allows origin) | `Authorization: Bearer <API_SERVER_KEY>` (or `HermesRoom <grant>` for room runs/grants; NAS JWT for `/api/cron/fire`) | None (all routes are HTTP) |
| **Kanban** | **Yes** (`/api/plugins/kanban/*`) | Dashboard auth (`X-Hermes-Session-Token` / OAuth cookie) | `hermes kanban ...` CLI & `kanban_*` agent tools |
| **Skills** | **Yes** (`/api/skills*` on Dashboard; `GET /v1/skills` on Gateway) | Dashboard auth (CRUD except local delete) / `Bearer API_SERVER_KEY` (Gateway list-only) | Deleting local skills (`skill_manage` tool or filesystem); `hermes skills` CLI |
| **MCP** | **Yes** (`/api/mcp/*`) | Dashboard auth (`X-Hermes-Session-Token` / OAuth cookie) | `hermes mcp ...` CLI & `/reload mcp` |
| **Multi-Agent / Delegation** | **Partial** (`/api/delegation/*` config; `POST /v1/runs` or `/chat` to trigger turns) | Dashboard auth (`/api/delegation/*`); `API_SERVER_KEY` (`/chat`, `/v1/runs`); `peer_pass` (`/api/peer/*`); `HermesRoom` (rooms) | Direct `delegate_task` subagent spawn (agent-internal tool only) |

