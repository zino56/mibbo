import { randomBytes } from "node:crypto";
import { ClientError } from "@mibbo/core";
import type { Pool } from "pg";
import { type TenantContext, withTenantTransaction, withUserTransaction } from "./rls.js";

export type TenantRole = "owner" | "admin" | "member";

export interface TenantRecord {
  id: string;
  name: string;
  slug: string;
  created_by_user_id: string;
  created_at: Date;
  updated_at: Date;
}

export interface TenantMembershipSummary {
  id: string;
  name: string;
  slug: string;
  role: TenantRole;
  createdAt: Date;
}

export interface TenantMemberRecord {
  userId: string;
  email: string;
  name: string;
  role: TenantRole;
  joinedAt: Date;
}

function toSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = randomBytes(4).toString("hex");
  return `${base || "workspace"}-${suffix}`;
}

/**
 * Lists tenants the authenticated user belongs to.
 * Uses SET LOCAL app.user_id inside a single transaction; RLS enforces user isolation.
 */
export async function listUserTenants(
  pool: Pool,
  userId: string,
): Promise<TenantMembershipSummary[]> {
  return withUserTransaction(pool, userId, async (client) => {
    const { rows } = await client.query<{
      id: string;
      name: string;
      slug: string;
      role: TenantRole;
      created_at: Date;
    }>(
      `select t.id, t.name, t.slug, tm.role, t.created_at
       from "tenants" t
       join "tenant_members" tm on tm."tenant_id" = t."id"
       where tm."user_id" = $1
       order by t."created_at" asc`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      role: r.role,
      createdAt: r.created_at,
    }));
  });
}

/**
 * Creates a new tenant and assigns the creator as 'owner' atomically via mibbo_create_tenant().
 */
export async function createTenant(
  pool: Pool,
  userId: string,
  name: string,
): Promise<TenantMembershipSummary> {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) {
    throw new ClientError("BAD_REQUEST", "Workspace name must be between 1 and 60 characters.");
  }
  const slug = toSlug(trimmed);
  return withUserTransaction(pool, userId, async (client) => {
    const { rows } = await client.query<TenantRecord>(
      `select * from mibbo_create_tenant($1, $2)`,
      [trimmed, slug],
    );
    const created = rows[0];
    if (!created) {
      throw new Error("mibbo_create_tenant returned no row");
    }
    return {
      id: created.id,
      name: created.name,
      slug: created.slug,
      role: "owner",
      createdAt: created.created_at,
    };
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verifies that `userId` is a member of `requestedTenantId`.
 * Never trusts browser-supplied tenant IDs without this DB membership check.
 */
export async function verifyTenantMembership(
  pool: Pool,
  userId: string,
  requestedTenantId: string,
): Promise<{ tenantId: string; role: TenantRole } | null> {
  if (!UUID_RE.test(requestedTenantId)) {
    return null;
  }
  return withUserTransaction(pool, userId, async (client) => {
    const { rows } = await client.query<{ tenant_id: string; role: TenantRole }>(
      `select "tenant_id", "role"
       from "tenant_members"
       where "tenant_id" = $1 and "user_id" = $2
       limit 1`,
      [requestedTenantId, userId],
    );
    const row = rows[0];
    return row ? { tenantId: row.tenant_id, role: row.role } : null;
  });
}

/**
 * Lists members of the verified tenant inside a strict SET LOCAL app.tenant_id transaction.
 */
export async function listTenantMembers(
  pool: Pool,
  ctx: TenantContext,
): Promise<TenantMemberRecord[]> {
  return withTenantTransaction(pool, ctx, async (client) => {
    const { rows } = await client.query<{
      user_id: string;
      email: string;
      name: string;
      role: TenantRole;
      created_at: Date;
    }>(
      `select tm."user_id", u."email", u."name", tm."role", tm."created_at"
       from "tenant_members" tm
       join "user" u on u."id" = tm."user_id"
       where tm."tenant_id" = $1
       order by tm."created_at" asc`,
      [ctx.tenantId],
    );
    return rows.map((r) => ({
      userId: r.user_id,
      email: r.email,
      name: r.name,
      role: r.role,
      joinedAt: r.created_at,
    }));
  });
}

/**
 * Renames a tenant inside a strict SET LOCAL app.tenant_id transaction.
 */
export async function renameTenant(
  pool: Pool,
  ctx: TenantContext,
  role: TenantRole,
  name: string,
): Promise<{ id: string; name: string }> {
  if (role !== "owner" && role !== "admin") {
    throw new ClientError("FORBIDDEN", "Only workspace owners or admins can rename a workspace.");
  }
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) {
    throw new ClientError("BAD_REQUEST", "Workspace name must be between 1 and 60 characters.");
  }
  return withTenantTransaction(pool, ctx, async (client) => {
    const { rows } = await client.query<{ id: string; name: string }>(
      `update "tenants"
       set "name" = $1, "updated_at" = CURRENT_TIMESTAMP
       where "id" = $2
       returning "id", "name"`,
      [trimmed, ctx.tenantId],
    );
    const row = rows[0];
    if (!row) {
      throw new ClientError("NOT_FOUND", "Workspace not found.");
    }
    return row;
  });
}

