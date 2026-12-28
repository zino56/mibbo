-- Fix atomic tenant creation under FORCE RLS.
-- The SECURITY DEFINER function is owned by mibbo_owner, and FORCE RLS applies
-- to table owners too. Set the transaction-local tenant context to the newly
-- generated tenant id and add the matching insert policy so the owner can
-- insert the tenant and its owner membership through the function only.

drop policy if exists "tenants_insert_policy" on "tenants";
create policy "tenants_insert_policy" on "tenants"
  for insert
  with check (
    "id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "created_by_user_id" = nullif(current_setting('app.user_id', true), '')
  );

create or replace function mibbo_create_tenant(p_name text, p_slug text)
returns "tenants"
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id text;
  v_tenant_id uuid := gen_random_uuid();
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

  perform set_config('app.tenant_id', v_tenant_id::text, true);

  insert into "tenants" ("id", "name", "slug", "created_by_user_id")
  values (v_tenant_id, btrim(p_name), btrim(p_slug), v_user_id)
  returning * into v_tenant;

  insert into "tenant_members" ("tenant_id", "user_id", "role")
  values (v_tenant_id, v_user_id, 'owner');

  return v_tenant;
end;
$$;

revoke all on function mibbo_create_tenant(text, text) from public;
grant execute on function mibbo_create_tenant(text, text) to mibbo_app;
