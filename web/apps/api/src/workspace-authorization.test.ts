import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { withTenantTransaction } from "./db/rls.js";
import { createTenant, listUserTenants } from "./db/tenants.js";
import { loadEnv } from "./env.js";
import { integrationEnabled, startTestDatabase, type TestDatabase } from "./testing/database.js";

const origin = "http://localhost:5174";
type User = { id: string; cookie: string };

describe.skipIf(!integrationEnabled)("workspace RPCs with real sessions and FORCE RLS", () => {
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
    const env = loadEnv({
      NODE_ENV: "test", DATABASE_URL: db.appUrl, SIGNUPS_ENABLED: "true",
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

  afterAll(async () => { await db?.close(); });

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
