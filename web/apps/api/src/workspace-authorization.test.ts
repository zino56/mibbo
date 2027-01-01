import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { businessGateway } from "./testing/business-gateway.js";
import { health, provision, retire } from "./operator/provision.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { withTenantTransaction } from "./db/rls.js";
import { createTenant, listUserTenants } from "./db/tenants.js";
import { loadEnv } from "./env.js";
import { integrationEnabled, startTestDatabase, type TestDatabase } from "./testing/database.js";

const origin = "http://localhost:5174";
type User = { id: string; cookie: string };

describe.skipIf(!integrationEnabled)("workspace RPCs with real sessions and FORCE RLS", () => {
  let dir: string;
  let db: TestDatabase;
  let app: ReturnType<typeof createApp>["app"];
  let alice: User;
  let owner: User;
  let admin: User;
  let a: string, b: string, c: string, revoked: string;

  async function signup(name: string): Promise<User> {
    const response = await app.request(origin + "/api/auth/sign-up/email", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ name, email: name + "@example.com", password: "Test-only-passphrase123!" }),
    });
    expect(response.status).toBe(200);
    const { user } = await response.json() as { user: { id: string } };
    const cookie = response.headers.getSetCookie().map((s) => s.split(";")[0]).join("; ");
    return { id: user.id, cookie };
  }

  function rpc(user: User | null, active: string, path: string, input: object) {
    return app.request(origin + "/rpc/" + path, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "x-mibbo-tenant-id": active,
        ...(user && { Cookie: user.cookie }),
      },
      body: JSON.stringify({ json: input }),
    });
  }

  beforeAll(async () => {
    db = await startTestDatabase();
    dir = mkdtempSync(join(tmpdir(), "mibbo-runtime-"));
    const env = loadEnv({
      MIBBO_RUNTIME_DIR: dir, NODE_ENV: "test", DATABASE_URL: db.appUrl, SIGNUPS_ENABLED: "true",
      WEB_ORIGIN: origin, BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: "test-only-workspace-authorization-secret",
    });
    ({ app } = createApp({
      env, pool: db.appPool, checkBreachedPasswords: false, sendEmail: async () => {},
    }));
    alice = await signup("alice");
    owner = await signup("private-owner");
    admin = await signup("admin");
    a = (await createTenant(db.appPool, alice.id, "Workspace A")).id;
    b = (await createTenant(db.appPool, owner.id, "Workspace B")).id;
    c = (await createTenant(db.appPool, owner.id, "Private C")).id;
    revoked = (await createTenant(db.appPool, owner.id, "Private D")).id;

    for (const [tenantId, userId, role] of [
      [a, admin.id, "member"], [b, alice.id, "member"],
      [b, admin.id, "admin"], [revoked, alice.id, "admin"],
    ] as const) {
      await withTenantTransaction(db.ownerPool, {
        userId: tenantId === a ? alice.id : owner.id, tenantId,
      }, (client) => client.query(
        "insert into tenant_members (tenant_id, user_id, role) values ($1, $2, $3)",
        [tenantId, userId, role],
      ));
    }
    expect((await rpc(alice, a, "spaces/members/list", { spaceId: revoked })).status).toBe(200);
    await withTenantTransaction(db.ownerPool, { userId: owner.id, tenantId: revoked },
      (client) => client.query("delete from tenant_members where tenant_id = $1 and user_id = $2",
        [revoked, alice.id]));
  });

  afterAll(async () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    await db?.close();
  });

  it("isolates two businesses through real RPCs and disables retired or unsafe routes", async () => {
    const x = await businessGateway(a);
    const y = await businessGateway(b);
    const start = vi.fn(async () => {});
    try {
      for (const g of [x, y]) writeFileSync(join(dir, g.m.tenantId + ".json"), JSON.stringify(g.m));
      await expect(provision(db.appPool, x.m, start)).rejects.toThrow();
      x.state.unsafe = true;
      await expect(provision(db.ownerPool, x.m, start)).rejects.toThrow("Unsafe");
      await expect(health(db.ownerPool, x.m)).rejects.toThrow();
      x.state.unsafe = false;
      const [first] = await provision(db.ownerPool, x.m, start);
      expect(await provision(db.ownerPool, x.m, start)).toEqual([first]);
      for (const conflict of [{ port: x.m.port }, { employees: x.m.employees }, { homeId: x.m.homeId }])
        await expect(provision(db.ownerPool, { ...y.m, ...conflict }, start)).rejects.toThrow();
      const [second] = await provision(db.ownerPool, y.m, start);
      expect(start).not.toHaveBeenCalled();
      const send = (tenant: string, botId: string, text: string) =>
        rpc(alice, tenant, "threads/send", { botId, text, imageHandling: "confirm" });
      expect((await send(a, second!, "wrong")).status).toBe(404);
      expect((await send(a, first!, "alpha")).status).toBe(200);
      expect((await send(b, second!, "beta")).status).toBe(200);
      await vi.waitFor(() => {
        expect(x.calls).toHaveLength(1);
        expect(y.calls).toHaveLength(1);
      }, { timeout: 5000 });
      expect(x.calls[0]).toContain("/p/support/api/sessions/session-" + a + "/chat/stream");
      expect(x.calls[0]).toContain("alpha");
      expect(y.calls[0]).toContain("beta");
      expect(y.calls[0]).not.toContain("alpha");
      expect((await send(a, first!, "again")).status).toBe(200);
      await vi.waitFor(() => expect(x.calls).toHaveLength(2));
      await vi.waitFor(async () => {
        const replies = await withTenantTransaction(db.appPool, { tenantId: a, userId: alice.id },
          client => client.query("select blocks from messages where role='bot'"));
        expect(replies.rows).toHaveLength(2);
        expect(replies.rows[1].blocks[0].text).toBe("Answer");
      }, { timeout: 5000 });
      expect(x.state.creates).toBe(1);
      x.state.unsafe = true;
      expect((await send(a, first!, "blocked")).status).toBe(412);
      x.state.unsafe = false;
      x.state.sessions = false;
      expect((await send(a, first!, "no fallback")).status).toBe(412);
      x.state.sessions = true;
      writeFileSync(join(dir, a + ".json"), JSON.stringify(y.m));
      expect((await send(a, first!, "misrouted")).status).toBe(412);
      expect(y.calls).toHaveLength(1);
      await expect(retire(db.appPool, a)).rejects.toThrow();
      await retire(db.ownerPool, a);
      await retire(db.ownerPool, a);
      await expect(provision(db.ownerPool, x.m, start)).rejects.toThrow();
      expect((await send(a, first!, "retired")).status).toBe(412);
      expect(x.calls).toHaveLength(2);
      await health(db.ownerPool, y.m);
    } finally { x.close(); y.close(); }
  });

  it("returns roles and permissions for B independently of the active role in A", async () => {
    for (const user of [alice, admin]) {
      const res = await rpc(user, a, "spaces/members/list", { spaceId: b });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ json: {
        canManage: user === admin,
        members: expect.arrayContaining([
          expect.objectContaining({ userId: alice.id, role: "member" }),
          expect.objectContaining({ userId: admin.id, role: "admin" }),
        ]),
      } });
    }
  });

  it("rejects absent and revoked membership without returning private records", async () => {
    for (const spaceId of [c, revoked]) {
      const res = await rpc(alice, a, "spaces/members/list", { spaceId });
      expect(res.status).toBe(403);
      expect(await res.text()).not.toMatch(/private-owner|Private [CD]|@example.com/);
    }
    expect((await rpc(null, a, "spaces/members/list", { spaceId: a })).status).toBe(401);
  });

  for (const [path, key] of [
    ["spaces/rename", "spaceId"], ["organizations/rename", "organizationId"],
  ] as const) {
    it(path + " denies member, nonmember, revoked and anonymous writes without changes", async () => {
      const snapshot = () => Promise.all([alice, owner].map((u) => listUserTenants(db.appPool, u.id)));
      const before = await snapshot();
      for (const target of [b, c, revoked]) {
        const res = await rpc(alice, a, path, { [key]: target, name: "Denied", role: "owner" });
        expect(res.status).toBe(403);
      }
      expect((await rpc(null, a, path, { [key]: a, name: "Denied" })).status).toBe(401);
      expect(await snapshot()).toEqual(before);
    });

    it(path + " permits the target owner and admin", async () => {
      for (const [user, target] of [[alice, a], [admin, b]] as const) {
        const name = "Updated " + key;
        const result = await rpc(user, a, path, { [key]: target, name });
        expect(result.status).toBe(200);
        expect(await result.json()).toMatchObject({ json: { id: target, name } });
        expect(await listUserTenants(db.appPool, user.id)).toContainEqual(
          expect.objectContaining({ id: target, name }),
        );
      }
    });
  }
});
