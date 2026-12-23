-- Mibbo Phase 3: employees, conversations, messages with composite tenant FKs and strict RLS

create table if not exists "employees" (
  "id" uuid primary key default gen_random_uuid(),
  "tenant_id" uuid not null references "tenants" ("id") on delete cascade,
  "name" text not null,
  "title" text not null default '',
  "color" text not null default '#4F46E5',
  "hermes_profile" text not null default '',
  "created_at" timestamptz not null default CURRENT_TIMESTAMP,
  "updated_at" timestamptz not null default CURRENT_TIMESTAMP,
  unique ("tenant_id", "id")
);

create index if not exists "employees_tenant_id_idx" on "employees" ("tenant_id");

create table if not exists "conversations" (
  "id" uuid primary key default gen_random_uuid(),
  "tenant_id" uuid not null references "tenants" ("id") on delete cascade,
  "employee_id" uuid not null,
  "seq" integer not null default 0,
  "created_at" timestamptz not null default CURRENT_TIMESTAMP,
  "updated_at" timestamptz not null default CURRENT_TIMESTAMP,
  unique ("tenant_id", "id"),
  unique ("tenant_id", "employee_id"),
  foreign key ("tenant_id", "employee_id") references "employees" ("tenant_id", "id") on delete cascade
);

create index if not exists "conversations_tenant_id_idx" on "conversations" ("tenant_id");

create table if not exists "messages" (
  "id" uuid primary key default gen_random_uuid(),
  "tenant_id" uuid not null references "tenants" ("id") on delete cascade,
  "conversation_id" uuid not null,
  "seq" integer not null,
  "role" text not null check ("role" in ('user', 'bot', 'system')),
  "blocks" jsonb not null,
  "author_user_id" text references "user" ("id") on delete set null,
  "author_name" text,
  "run_id" uuid,
  "created_at" timestamptz not null default CURRENT_TIMESTAMP,
  unique ("tenant_id", "id"),
  unique ("conversation_id", "seq"),
  foreign key ("tenant_id", "conversation_id") references "conversations" ("tenant_id", "id") on delete cascade
);

create index if not exists "messages_conversation_seq_idx" on "messages" ("conversation_id", "seq");
create index if not exists "messages_tenant_id_idx" on "messages" ("tenant_id");

grant select, insert, update, delete on "employees", "conversations", "messages" to mibbo_app;

-- Row-Level Security (fail-closed when app.tenant_id is unset)
alter table "employees" enable row level security;
alter table "employees" force row level security;

alter table "conversations" enable row level security;
alter table "conversations" force row level security;

alter table "messages" enable row level security;
alter table "messages" force row level security;

drop policy if exists "employees_tenant_isolation" on "employees";
create policy "employees_tenant_isolation" on "employees"
  for all
  using ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

drop policy if exists "conversations_tenant_isolation" on "conversations";
create policy "conversations_tenant_isolation" on "conversations"
  for all
  using ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

drop policy if exists "messages_tenant_isolation" on "messages";
create policy "messages_tenant_isolation" on "messages"
  for all
  using ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

