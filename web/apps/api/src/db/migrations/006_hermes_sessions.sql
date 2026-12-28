-- Mibbo Phase 1 Control Plane: map Mibbo conversations to persistent Hermes sessions

alter table "conversations"
  add column if not exists "hermes_session_id" text;

create index if not exists "conversations_tenant_hermes_session_idx"
  on "conversations" ("tenant_id", "hermes_session_id")
  where "hermes_session_id" is not null;

