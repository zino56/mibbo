-- The operator owns the registry. Serving credentials can only read it.
create table business_runtimes (
  tenant_id uuid primary key references tenants(id) on delete restrict,
  port integer not null unique check (port between 1024 and 65535),
  home_id uuid not null unique,
  mode text not null check (mode in ('attach','docker')),
  version text not null,
  plan text not null,
  retired boolean not null default false,
  active boolean not null default false
);

create table employee_profiles (
  tenant_id uuid not null references business_runtimes(tenant_id),
  employee_id uuid not null,
  profile text not null check (profile ~ '^[a-z][a-z0-9_-]{0,30}$' and profile not in ('hermes','default')),
  key_digest text not null unique,
  primary key (tenant_id, employee_id),
  unique (tenant_id, profile),
  foreign key (tenant_id, employee_id) references employees(tenant_id, id) on delete restrict
);

alter table business_runtimes enable row level security;
alter table business_runtimes force row level security;
alter table employee_profiles enable row level security;
alter table employee_profiles force row level security;
create policy runtime_scope on business_runtimes
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create policy profile_scope on employee_profiles
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
revoke all on business_runtimes, employee_profiles from public, mibbo_app;
grant select on business_runtimes, employee_profiles to mibbo_app;
