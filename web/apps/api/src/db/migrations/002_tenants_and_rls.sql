-- Mibbo Phase 2: tenants, tenant_members, restricted runtime role, and strict RLS

create table if not exists "tenants" (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null,
  "slug" text not null unique,
  "created_by_user_id" text not null references "user" ("id") on delete restrict,
  "created_at" timestamptz not null default CURRENT_TIMESTAMP,
  "updated_at" timestamptz not null default CURRENT_TIMESTAMP
);

create table if not exists "tenant_members" (
  "id" uuid primary key default gen_random_uuid(),
  "tenant_id" uuid not null references "tenants" ("id") on delete cascade,
  "user_id" text not null references "user" ("id") on delete cascade,
  "role" text not null check ("role" in ('owner', 'admin', 'member')),
  "created_at" timestamptz not null default CURRENT_TIMESTAMP,
  unique ("tenant_id", "user_id")
);

create index if not exists "tenant_members_user_id_idx" on "tenant_members" ("user_id");
create index if not exists "tenant_members_tenant_id_idx" on "tenant_members" ("tenant_id");

-- Restricted application role (NOSUPERUSER NOBYPASSRLS)
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mibbo_app') then
    create role mibbo_app with login password 'mibbo_dev_app_pw' nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
  end if;
end
$$;

grant usage on schema public to mibbo_app;
grant select, insert, update, delete on "user", "session", "account", "verification", "rateLimit", "tenants", "tenant_members" to mibbo_app;

-- Row-Level Security on tenant-owned tables (fail-closed when app.tenant_id / app.user_id unset)
alter table "tenants" enable row level security;
alter table "tenants" force row level security;

alter table "tenant_members" enable row level security;
alter table "tenant_members" force row level security;

drop policy if exists "tenants_select_policy" on "tenants";
create policy "tenants_select_policy" on "tenants"
  for select
  using (
    "id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    or exists (
      select 1
      from "tenant_members" tm
      where tm."tenant_id" = "tenants"."id"
        and tm."user_id" = nullif(current_setting('app.user_id', true), '')
    )
  );

drop policy if exists "tenants_update_policy" on "tenants";
create policy "tenants_update_policy" on "tenants"
  for update
  using ("id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check ("id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

drop policy if exists "tenants_delete_policy" on "tenants";
create policy "tenants_delete_policy" on "tenants"
  for delete
  using ("id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

drop policy if exists "tenant_members_select_policy" on "tenant_members";
create policy "tenant_members_select_policy" on "tenant_members"
  for select
  using (
    "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    or "user_id" = nullif(current_setting('app.user_id', true), '')
  );

drop policy if exists "tenant_members_insert_policy" on "tenant_members";
create policy "tenant_members_insert_policy" on "tenant_members"
  for insert
  with check ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

drop policy if exists "tenant_members_update_policy" on "tenant_members";
create policy "tenant_members_update_policy" on "tenant_members"
  for update
  using ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

drop policy if exists "tenant_members_delete_policy" on "tenant_members";
create policy "tenant_members_delete_policy" on "tenant_members"
  for delete
  using ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Narrowly-scoped SECURITY DEFINER function for initial tenant creation before app.tenant_id exists.
-- Reads app.user_id from transaction-local setting (never trusts an arbitrary user_id parameter).
create or replace function mibbo_create_tenant(p_name text, p_slug text)
returns "tenants"
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id text;
  v_tenant "tenants";
begin
  v_user_id := nullif(current_setting('app.user_id', true), '');
  if v_user_id is null then
    raise exception 'mibbo_user_context_missing' using errcode = '42501';
  end if;

  if p_name is null or length(btrim(p_name)) < 1 or length(btrim(p_name)) > 60 then
    raise exception 'mibbo_invalid_tenant_name' using errcode = '22023';
  end if;

  if p_slug is null or length(btrim(p_slug)) < 1 or length(btrim(p_slug)) > 80 then
    raise exception 'mibbo_invalid_tenant_slug' using errcode = '22023';
  end if;

  insert into "tenants" ("name", "slug", "created_by_user_id")
  values (btrim(p_name), btrim(p_slug), v_user_id)
  returning * into v_tenant;

  insert into "tenant_members" ("tenant_id", "user_id", "role")
  values (v_tenant."id", v_user_id, 'owner');

  return v_tenant;
end;
$$;

revoke all on function mibbo_create_tenant(text, text) from public;
grant execute on function mibbo_create_tenant(text, text) to mibbo_app;

