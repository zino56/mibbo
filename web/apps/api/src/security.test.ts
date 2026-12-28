import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { createPgPool } from "./db/pool.js";
import { verifyRoleEnforcesRls, withTenantTransaction, withUserTransaction } from "./db/rls.js";
import { createEmailSender, type AuthEmailMessage } from "./email.js";
import { loadEnv } from "./env.js";

const OWNER_DB_URL = process.env.MIGRATION_DATABASE_URL;
const APP_DB_PASSWORD = process.env.MIBBO_APP_DB_PASSWORD;
const APP_DB_URL =
  process.env.DATABASE_URL ??
  (APP_DB_PASSWORD
    ? `postgresql://mibbo_app:${encodeURIComponent(APP_DB_PASSWORD)}@127.0.0.1:5432/mibbo`
    : undefined);

if (!OWNER_DB_URL) {
  throw new Error(
    "MIGRATION_DATABASE_URL environment variable is required to run security.test.ts",
  );
}
if (!APP_DB_URL) {
  throw new Error(
    "DATABASE_URL or MIBBO_APP_DB_PASSWORD environment variable is required to run security.test.ts",
  );
}

function extractCookieHeader(res: Response): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  return raw.map((c) => c.split(";")[0]).join("; ");
}

describe("Mibbo Phase 1 & Phase 2 Security Suite", () => {
  const ownerPool = createPgPool(OWNER_DB_URL, { max: 2 });
  const appPool = createPgPool(APP_DB_URL, { max: 5 });
  const sentEmails: AuthEmailMessage[] = [];

  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: APP_DB_URL,
    BETTER_AUTH_URL: "http://localhost:5174",
    WEB_ORIGIN: "http://localhost:5174",
    BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long-0001",
    AUTH_RATE_LIMIT_ENABLED: "false",
    REQUIRE_EMAIL_VERIFICATION: "false",
    SIGNUPS_ENABLED: "true",
    EMAIL_PROVIDER: "console",
  });

  const { app } = createApp({
    env,
    pool: appPool,
    checkBreachedPasswords: false,
    sendEmail: async (msg) => {
      sentEmails.push(msg);
    },
  });

  beforeAll(async () => {
    await runMigrations(OWNER_DB_URL);
    // Clean test data using ownerPool before running suite
    await ownerPool.query(
      'TRUNCATE TABLE "tenant_members", "tenants", "session", "account", "verification", "rateLimit", "user" CASCADE',
    );
  });

  afterAll(async () => {
    await appPool.end();
    await ownerPool.end();
  });

  it("1-3. user can register, log in, maintain session, and log out", async () => {
    const signupRes = await app.request("http://localhost:5174/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        name: "Alice",
        email: "alice@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    expect(signupRes.status).toBe(200);
    const setCookies = signupRes.headers.getSetCookie?.() ?? [];
    expect(setCookies.some((c) => c.toLowerCase().includes("httponly"))).toBe(true);

    const loginRes = await app.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "alice@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = extractCookieHeader(loginRes);
    expect(cookie).toContain("better-auth.session_token=");

    // Session works on /api/tenants
    const meRes = await app.request("http://localhost:5174/api/tenants", {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);

    // Log out invalidates session
    const logoutRes = await app.request("http://localhost:5174/api/auth/sign-out", {
      method: "POST",
      headers: { Cookie: cookie, Origin: "http://localhost:5174" },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogoutRes = await app.request("http://localhost:5174/api/tenants", {
      headers: { Cookie: cookie },
    });
    expect(afterLogoutRes.status).toBe(401);
  });

  it("4-5. expired and invalid sessions are rejected", async () => {
    // Invalid / tampered cookie
    const badRes = await app.request("http://localhost:5174/api/tenants", {
      headers: { Cookie: "better-auth.session_token=tampered.invalid.token" },
    });
    expect(badRes.status).toBe(401);

    // Log in, then expire session in DB
    const loginRes = await app.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "alice@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    const cookie = extractCookieHeader(loginRes);
    await ownerPool.query(
      `UPDATE "session" SET "expiresAt" = NOW() - INTERVAL '1 hour'`,
    );
    const expiredRes = await app.request("http://localhost:5174/api/tenants", {
      headers: { Cookie: cookie },
    });
    expect(expiredRes.status).toBe(401);
  });

  it("6. rate limiting blocks excessive login attempts (429)", async () => {
    const rateEnv = loadEnv({
      NODE_ENV: "test",
      DATABASE_URL: APP_DB_URL,
      BETTER_AUTH_URL: "http://localhost:5174",
      WEB_ORIGIN: "http://localhost:5174",
      BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long-0001",
      AUTH_RATE_LIMIT_ENABLED: "true",
      REQUIRE_EMAIL_VERIFICATION: "false",
    });
    const { app: rateApp } = createApp({
      env: rateEnv,
      pool: appPool,
      checkBreachedPasswords: false,
      sendEmail: async () => undefined,
    });

    let lastStatus = 0;
    for (let i = 0; i < 12; i++) {
      const res = await rateApp.request("http://localhost:5174/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5174",
          "x-forwarded-for": "203.0.113.77",
        },
        body: JSON.stringify({
          email: "alice@example.com",
          password: "wrong-password-123",
        }),
      });
      lastStatus = res.status;
      if (lastStatus === 429) break;
    }
    expect(lastStatus).toBe(429);
  });

  it("7. unverified users follow REQUIRE_EMAIL_VERIFICATION policy", async () => {
    const verifyEnv = loadEnv({
      NODE_ENV: "test",
      DATABASE_URL: APP_DB_URL,
      BETTER_AUTH_URL: "http://localhost:5174",
      WEB_ORIGIN: "http://localhost:5174",
      BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long-0001",
      AUTH_RATE_LIMIT_ENABLED: "false",
      REQUIRE_EMAIL_VERIFICATION: "true",
      SIGNUPS_ENABLED: "true",
    });
    const { app: verifyApp } = createApp({
      env: verifyEnv,
      pool: appPool,
      checkBreachedPasswords: false,
      sendEmail: async (msg) => {
        sentEmails.push(msg);
      },
    });

    const regRes = await verifyApp.request("http://localhost:5174/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        name: "Unverified User",
        email: "unverified@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    expect(regRes.status).toBe(200);

    const blockedLogin = await verifyApp.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "unverified@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    expect(blockedLogin.status).toBe(403);

    // Complete email verification using captured token
    const verifyMsg = [...sentEmails]
      .reverse()
      .find((m) => m.kind === "verification" && m.to === "unverified@example.com");
    expect(verifyMsg).toBeDefined();
    const verifyToken = new URL(verifyMsg!.url).searchParams.get("token");
    expect(verifyToken).toBeTruthy();

    const verifyRes = await verifyApp.request(
      `http://localhost:5174/api/auth/verify-email?token=${encodeURIComponent(verifyToken!)}`,
      { method: "GET", headers: { Origin: "http://localhost:5174" } },
    );
    expect(verifyRes.status).toBe(200);

    const verifiedLogin = await verifyApp.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "unverified@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    expect(verifiedLogin.status).toBe(200);
  });

  it("7b. password reset invalidates old password and accepts new password", async () => {
    const resetReq = await app.request("http://localhost:5174/api/auth/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "unverified@example.com",
        redirectTo: "http://localhost:5174/reset-password",
      }),
    });
    expect(resetReq.status).toBe(200);

    const resetMsg = [...sentEmails]
      .reverse()
      .find((m) => m.kind === "password-reset" && m.to === "unverified@example.com");
    expect(resetMsg).toBeDefined();
    const parsedResetUrl = new URL(resetMsg!.url);
    const resetToken =
      parsedResetUrl.searchParams.get("token") ??
      parsedResetUrl.pathname.split("/").filter(Boolean).pop() ??
      null;
    expect(resetToken).toBeTruthy();

    const resetConfirm = await app.request("http://localhost:5174/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        newPassword: "brand-new-secure-password-789",
        token: resetToken,
      }),
    });
    expect(resetConfirm.status).toBe(200);

    // Old password no longer works
    const oldLogin = await app.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "unverified@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    expect(oldLogin.status).toBe(401);

    // New password works
    const newLogin = await app.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "unverified@example.com",
        password: "brand-new-secure-password-789",
      }),
    });
    expect(newLogin.status).toBe(200);
  });

  it("8-11. tenant creation, owner membership, cross-tenant isolation, and spoofed x-mibbo-tenant-id rejection", async () => {
    // Log in Alice
    const aliceLogin = await app.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "alice@example.com",
        password: "correct-horse-battery-staple",
      }),
    });
    const aliceCookie = extractCookieHeader(aliceLogin);

    // Alice creates a tenant
    const createRes = await app.request("http://localhost:5174/api/tenants", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: aliceCookie,
        Origin: "http://localhost:5174",
      },
      body: JSON.stringify({ name: "Acme Corp" }),
    });
    expect(createRes.status).toBe(201);
    const acme = (await createRes.json()) as { id: string; role: string; name: string };
    expect(acme.role).toBe("owner");
    expect(acme.name).toBe("Acme Corp");

    // Alice can read Acme members
    const aliceMembersRes = await app.request(
      `http://localhost:5174/api/tenants/${acme.id}/members`,
      { headers: { Cookie: aliceCookie } },
    );
    expect(aliceMembersRes.status).toBe(200);
    const aliceMembers = (await aliceMembersRes.json()) as {
      members: Array<{ email: string; role: string }>;
    };
    expect(aliceMembers.members).toHaveLength(1);
    expect(aliceMembers.members[0]?.email).toBe("alice@example.com");
    expect(aliceMembers.members[0]?.role).toBe("owner");

    // Register & log in Bob (Tenant B)
    await app.request("http://localhost:5174/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        name: "Bob",
        email: "bob@example.com",
        password: "another-strong-password-456",
      }),
    });
    const bobLogin = await app.request("http://localhost:5174/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5174" },
      body: JSON.stringify({
        email: "bob@example.com",
        password: "another-strong-password-456",
      }),
    });
    const bobCookie = extractCookieHeader(bobLogin);

    // Bob creates Tenant B (Beta Labs) and can access it
    const bobCreateRes = await app.request("http://localhost:5174/api/tenants", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: bobCookie,
        Origin: "http://localhost:5174",
      },
      body: JSON.stringify({ name: "Beta Labs" }),
    });
    expect(bobCreateRes.status).toBe(201);
    const beta = (await bobCreateRes.json()) as { id: string; role: string; name: string };
    expect(beta.role).toBe("owner");

    const bobReadBeta = await app.request(
      `http://localhost:5174/api/tenants/${beta.id}/members`,
      { headers: { Cookie: bobCookie } },
    );
    expect(bobReadBeta.status).toBe(200);

    // Alice cannot access Bob's Tenant B
    const aliceReadBeta = await app.request(
      `http://localhost:5174/api/tenants/${beta.id}/members`,
      { headers: { Cookie: aliceCookie } },
    );
    expect(aliceReadBeta.status).toBe(401);

    // Bob cannot access Alice's Tenant A via REST
    const bobReadAcme = await app.request(
      `http://localhost:5174/api/tenants/${acme.id}/members`,
      { headers: { Cookie: bobCookie } },
    );
    expect(bobReadAcme.status).toBe(401);

    // Bob spoofing x-mibbo-tenant-id on oRPC is rejected (401)
    const bobSpoofRpc = await app.request("http://localhost:5174/rpc/spaces/members/list", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: bobCookie,
        Origin: "http://localhost:5174",
        "x-mibbo-tenant-id": acme.id,
      },
      body: JSON.stringify({ json: { spaceId: acme.id } }),
    });
    expect(bobSpoofRpc.status).toBe(401);

    // Cross-site cookie request to /rpc/* is blocked by CSRF check (403)
    const csrfRes = await app.request("http://localhost:5174/rpc/me", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: aliceCookie,
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify({}),
    });
    expect(csrfRes.status).toBe(403);
  });

  it("12-13. queries without tenant context fail closed and mibbo_app cannot bypass RLS", async () => {
    const role = await verifyRoleEnforcesRls(appPool);
    expect(role.roleName).toBe("mibbo_app");
    expect(role.isSuperuser).toBe(false);
    expect(role.bypassRls).toBe(false);

    // Unscoped query on appPool (no SET LOCAL app.tenant_id / app.user_id) returns 0 rows
    const tenantsRes = await appPool.query('SELECT * FROM "tenants"');
    expect(tenantsRes.rows).toHaveLength(0);

    const membersRes = await appPool.query('SELECT * FROM "tenant_members"');
    expect(membersRes.rows).toHaveLength(0);

    // Unscoped INSERT into tenants fails RLS check
    await expect(
      appPool.query(
        `INSERT INTO "tenants" ("name", "slug", "created_by_user_id") VALUES ('Bypass', 'bypass', 'fake')`,
      ),
    ).rejects.toThrow();

    // mibbo_create_tenant rejects empty/whitespace name or slug (SQLSTATE 22023)
    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT set_config('app.user_id', 'user-test', true)`);
      await expect(
        client.query(`SELECT * FROM mibbo_create_tenant('   ', 'valid-slug')`),
      ).rejects.toMatchObject({ code: "22023" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    // Scoped transaction only sees its own tenant.
    // FORCE RLS also applies to mibbo_owner, so resolve a tenant through a user context.
    const { rows: users } = await ownerPool.query<{ id: string }>(
      'SELECT "id" FROM "user" WHERE "email" = $1',
      ["alice@example.com"],
    );
    const aliceUser = users[0]!;
    const allOwnerTenants = await withUserTransaction(
      ownerPool,
      aliceUser.id,
      async (client) =>
        (
          await client.query<{ id: string; created_by_user_id: string }>(
            'SELECT "id", "created_by_user_id" FROM "tenants" ORDER BY "created_at" LIMIT 1',
          )
        ).rows,
    );
    const target = allOwnerTenants[0]!;
    const scopedRows = await withTenantTransaction(
      appPool,
      { userId: target.created_by_user_id, tenantId: target.id },
      async (client) => (await client.query('SELECT id FROM "tenants"')).rows,
    );
    expect(scopedRows).toHaveLength(1);
    expect(scopedRows[0]?.id).toBe(target.id);
  });

  it("14. cookies, tokens, and reset URLs are never logged", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const sender = createEmailSender({
        emailProvider: "console",
        emailFrom: "noreply@mibbo.local",
        resendApiKey: "",
        nodeEnv: "production",
      });
      await sender({
        kind: "password-reset",
        to: "alice@example.com",
        url: "https://mibbo.app/reset-password?token=SUPER_SECRET_TOKEN_XYZ",
      });
      const logged = infoSpy.mock.calls.flat().join(" ");
      expect(logged).not.toContain("SUPER_SECRET_TOKEN_XYZ");
      expect(logged).not.toContain("alice@example.com");
    } finally {
      infoSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("15. SIGNUPS_ENABLED defaults to false and blocks uninvited signup with 403", async () => {
    const closedEnv = loadEnv({
      NODE_ENV: "test",
      DATABASE_URL: APP_DB_URL,
      BETTER_AUTH_URL: "http://localhost:5174",
      WEB_ORIGIN: "http://localhost:5174",
      BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long-0001",
      AUTH_RATE_LIMIT_ENABLED: "false",
      REQUIRE_EMAIL_VERIFICATION: "false",
      EMAIL_PROVIDER: "console",
    });
    const { app: closedApp } = createApp({
      env: closedEnv,
      pool: appPool,
      checkBreachedPasswords: false,
      sendEmail: async () => undefined,
    });
    const capRes = await closedApp.request("http://localhost:5174/api/auth/capabilities");
    expect(capRes.status).toBe(200);
    const capBody = (await capRes.json()) as { registrationOpen: boolean };
    expect(capBody.registrationOpen).toBe(false);

    const regRes = await closedApp.request("http://localhost:5174/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "blocked@example.com",
        password: "StrongPassword123!",
        name: "Blocked",
      }),
    });
    expect(regRes.status).toBe(403);
  });
});

