import { Hono } from "hono";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { loadEnv } from "../env.js";
import { mountRpcRoute } from "../http/rpc-route.js";
import { createMibboRouter } from "../router.js";
import { listTenantMembers, renameTenant, type TenantRole } from "./tenants.js";

const ctx = { userId: "user", tenantId: "11111111-1111-4111-8111-111111111111" };

function fixture(initial: TenantRole | null, locked = initial) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('select "tenant_id", "role"') || sql.includes("for share")) {
      expect(params).toEqual([ctx.tenantId, ctx.userId]);
      const role = sql.includes("for share") ? locked : initial;
      return { rows: role ? [{ role, tenant_id: ctx.tenantId }] : [] };
    }
    if (sql.includes("space_name")) {
      return { rows: [{ space_name: "Target", user_id: ctx.userId, role: locked }] };
    }
    if (sql.includes('update "tenants"')) return { rows: [{ id: ctx.tenantId, name: "New" }] };
    return { rows: [] };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  return { query, pool };
}

describe("target membership enforcement", () => {
  it.each(["spaces/rename", "organizations/rename", "spaces/members/list"])(
    "rejects an unrelated target in %s even when the active role is owner",
    async (path) => {
      const { pool } = fixture(null);
      const app = new Hono();
      const env = loadEnv({ NODE_ENV: "test", DATABASE_URL: "unused" });
      mountRpcRoute(app, createMibboRouter({ env }), async () => ({
        sessionId: "session", setCookies: [],
        actor: {
          userId: ctx.userId, name: "Alice", email: "alice@example.com", emailVerified: true,
          tenantId: "22222222-2222-4222-8222-222222222222", tenantRole: "owner",
        },
      }), pool, env);
      const result = await app.request("http://localhost/rpc/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ json: {
          spaceId: ctx.tenantId, organizationId: ctx.tenantId, name: "Denied",
        } }),
      });
      expect(result.status).toBe(403);
    },
  );

  it.each(["owner", "admin", "member"] as const)("uses the target %s role", async (role) => {
    const { pool } = fixture(role);
    const result = await listTenantMembers(pool, ctx);
    expect(result.canManage).toBe(role !== "member");
    expect(result.members[0]?.role).toBe(role);
    if (role !== "member") {
      await expect(renameTenant(pool, ctx, "New")).resolves.toEqual({ id: ctx.tenantId, name: "New" });
    }
  });

  it.each([null, "member"] as const)("never sets target context for a denied rename (%s)", async (role) => {
    const { pool, query } = fixture(role);
    await expect(renameTenant(pool, ctx, "New")).rejects.toThrow("Workspace access denied");
    expect(query.mock.calls.some(([, args]) => args?.length === 1 && args[0] === ctx.tenantId)).toBe(false);
  });

  it.each([null, "member"] as const)("rechecks revocation or downgrade (%s) before writing", async (role) => {
    const { pool, query } = fixture("admin", role);
    await expect(renameTenant(pool, ctx, "New")).rejects.toThrow("Workspace access denied");
    expect(query.mock.calls.some(([sql]) => sql.includes('update "tenants"'))).toBe(false);
    expect(query).toHaveBeenLastCalledWith("ROLLBACK");
  });

  it("never queries private data after revocation", async () => {
    const { pool, query } = fixture("member", null);
    await expect(listTenantMembers(pool, ctx)).rejects.toThrow("Workspace access denied");
    expect(query.mock.calls.some(([sql]) => sql.includes("space_name"))).toBe(false);
  });
});
