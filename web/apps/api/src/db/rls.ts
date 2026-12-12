import type { Pool, PoolClient } from "pg";

export type TenantContext = {
  userId: string;
  tenantId: string;
};

/**
 * Transaction-local PostgreSQL RLS context helpers.
 * Adapted from research/rakazo/packages/db/src/database/row-security.ts,
 * hardened to ALWAYS use BEGIN ... SET LOCAL ... COMMIT on a single PoolClient
 * (never session-level SET).
 */
export async function withUserTransaction<T>(
  pool: Pool,
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!userId) {
    throw new Error("withUserTransaction requires a non-empty userId");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Executes queries inside a single transaction with verified tenant context.
 * Calls SET LOCAL via set_config(..., true) so context cannot bleed across pooled connections.
 */
export async function withTenantTransaction<T>(
  pool: Pool,
  ctx: TenantContext,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!ctx.userId || !ctx.tenantId) {
    throw new Error("withTenantTransaction requires both userId and tenantId");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [ctx.userId]);
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Verifies that the current DB role is non-superuser and cannot bypass RLS.
 */
export async function verifyRoleEnforcesRls(pool: Pool): Promise<{
  roleName: string;
  isSuperuser: boolean;
  bypassRls: boolean;
}> {
  const { rows } = await pool.query<{
    rolname: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
  }>("SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
  const row = rows[0];
  if (!row) throw new Error("Could not inspect current_user in pg_roles");
  return {
    roleName: row.rolname,
    isSuperuser: row.rolsuper,
    bypassRls: row.rolbypassrls,
  };
}

