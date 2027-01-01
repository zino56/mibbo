import type { Pool } from "pg";
import { withTenantTransaction } from "../db/rls.js";
import { digest, probe, type Business } from "../hermes/business.js";

function transaction<T>(pool: Pool, tenantId: string,
  fn: Parameters<typeof withTenantTransaction<T>>[2]) {
  return withTenantTransaction(pool, { tenantId, userId: "runtime-operator" }, fn);
}

// Reserve all unique identities before creating Docker resources. A crash
// leaves a pending reservation. Only the same plan can resume it.
export async function provision(pool: Pool, m: Business, start: (m: Business) => Promise<void>) {
  const plan = digest(JSON.stringify(m));
  const ids = await transaction(pool, m.tenantId, async client => {
    await client.query(`insert into business_runtimes
      (tenant_id, port, home_id, mode, version, plan) values ($1,$2,$3,$4,$5,$6)
      on conflict (tenant_id) do nothing`, [m.tenantId, m.port, m.homeId, m.mode, m.version, plan]);
    const row = await client.query(`select tenant_id from business_runtimes
      where tenant_id=$1 and plan=$2 and not retired for update`, [m.tenantId, plan]);
    if (!row.rowCount) throw new Error("Conflicting or retired runtime");
    const unmanaged = await client.query(`select 1 from employees e
      where e.tenant_id=$1 and not exists (select 1 from employee_profiles p
        where p.tenant_id=e.tenant_id and p.employee_id=e.id) limit 1`, [m.tenantId]);
    if (unmanaged.rowCount) throw new Error("Cannot adopt a workspace with existing employees");
    const ids: string[] = [];
    for (const e of m.employees) {
      const found = await client.query(`select employee_id from employee_profiles
        where tenant_id=$1 and profile=$2`, [m.tenantId, e.profile]);
      if (found.rowCount) {
        ids.push(found.rows[0].employee_id);
        continue;
      }
      const employee = await client.query(`insert into employees(tenant_id,name,title,hermes_profile)
        values ($1,$2,'AI Employee',$3) returning id`, [m.tenantId, e.name, e.profile]);
      const id = employee.rows[0].id;
      await client.query("insert into conversations(tenant_id,employee_id) values ($1,$2)", [m.tenantId, id]);
      await client.query(`insert into employee_profiles(tenant_id,employee_id,profile,key_digest)
        values ($1,$2,$3,$4)`, [m.tenantId, id, e.profile, digest(e.key)]);
      ids.push(id);
    }
    return ids;
  });
  if (m.mode === "docker") await start(m);
  for (const employee of m.employees) await probe(m, employee);
  await transaction(pool, m.tenantId, async client => {
    const updated = await client.query(`update business_runtimes set active=true
      where tenant_id=$1 and plan=$2 and not retired`, [m.tenantId, plan]);
    if (!updated.rowCount) throw new Error("Runtime retired");
  });
  return ids;
}

export async function health(pool: Pool, m: Business) {
  const found = await transaction(pool, m.tenantId, client => client.query(
    "select 1 from business_runtimes where tenant_id=$1 and active and plan=$2",
    [m.tenantId, digest(JSON.stringify(m))]));
  if (!found.rowCount) throw new Error("No matching active runtime");
  for (const employee of m.employees) await probe(m, employee);
}

export async function retire(pool: Pool, tenantId: string) {
  return transaction(pool, tenantId, async client => {
    const result = await client.query(`update business_runtimes set active=false, retired=true
      where tenant_id=$1 returning mode, plan`, [tenantId]);
    if (!result.rowCount) throw new Error("No runtime");
    return result.rows[0] as { mode: string; plan: string };
  });
}
