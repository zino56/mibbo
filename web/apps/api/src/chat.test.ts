import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { claimConversationHermesSessionId } from "./db/employees.js";
import { runMigrations } from "./db/migrate.js";
import { createPgPool } from "./db/pool.js";
import { withTenantTransaction } from "./db/rls.js";
import { loadEnv, validateHermesBaseUrl } from "./env.js";
import { HermesError, HttpHermesRuntime } from "./hermes/runtime.js";

const FAKE_HERMES_KEY = "hermes-test-secret-key-do-not-leak";

async function startFakeHermesServer(): Promise<{
  baseUrl: string;
  requests: Array<{ url: string; auth: string | undefined; body: string }>;
  close: () => Promise<void>;
}> {
  const requests: Array<{ url: string; auth: string | undefined; body: string }> = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks).toString("utf8");
    requests.push({ url: req.url ?? "", auth: req.headers.authorization, body });

    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    if (req.url === "/v1/chat/completions" || req.url === "/p/maya/v1/chat/completions") {
      if (req.headers.authorization !== `Bearer ${FAKE_HERMES_KEY}`) {
        res.writeHead(401, { "Content-Type": "text/plain" });
        // Intentionally echo auth header to verify API never logs/leaks it
        res.end(`Unauthorized: ${req.headers.authorization ?? ""}`);
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "from Maya!" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind fake Hermes server");
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

describe("HermesRuntime & URL validation (no DB required)", () => {
  it("validates HERMES_BASE_URL strictly by parsing", () => {
    expect(validateHermesBaseUrl("http://127.0.0.1:8642")).toBe("http://127.0.0.1:8642");
    expect(validateHermesBaseUrl("http://localhost:8642")).toBe("http://localhost:8642");
    expect(validateHermesBaseUrl("http://[::1]:8642")).toBe("http://[::1]:8642");

    expect(() => validateHermesBaseUrl("https://127.0.0.1:8642")).toThrow();
    expect(() => validateHermesBaseUrl("http://user:pass@127.0.0.1:8642")).toThrow();
    expect(() => validateHermesBaseUrl("http://127.0.0.1.evil.com:8642")).toThrow();
    expect(() => validateHermesBaseUrl("http://192.168.1.10:8642")).toThrow();
    expect(() => validateHermesBaseUrl("not-a-url")).toThrow();
  });

  it("streams from /v1/chat/completions when HERMES_PROFILE is empty in exact development", async () => {
    const fake = await startFakeHermesServer();
    try {
      const runtime = new HttpHermesRuntime({
        baseUrl: fake.baseUrl,
        apiKey: FAKE_HERMES_KEY,
        isExactDevelopment: true,
        defaultProfile: "",
      });

      expect(await runtime.health()).toEqual({ ok: true });

      const deltas: string[] = [];
      for await (const delta of runtime.streamChat({
        profile: "",
        messages: [{ role: "user", content: "Hi" }],
      })) {
        deltas.push(delta);
      }
      expect(deltas.join("")).toBe("Hello from Maya!");
      expect(fake.requests.at(-1)?.url).toBe("/v1/chat/completions");
    } finally {
      await fake.close();
    }
  });

  it("uses /p/<profile>/v1/chat/completions when HERMES_PROFILE is set", async () => {
    const fake = await startFakeHermesServer();
    try {
      const runtime = new HttpHermesRuntime({
        baseUrl: fake.baseUrl,
        apiKey: FAKE_HERMES_KEY,
        isExactDevelopment: false,
        defaultProfile: "maya",
      });

      const deltas: string[] = [];
      for await (const delta of runtime.streamChat({
        profile: "",
        messages: [{ role: "user", content: "Hi" }],
      })) {
        deltas.push(delta);
      }
      expect(deltas.join("")).toBe("Hello from Maya!");
      expect(fake.requests.at(-1)?.url).toBe("/p/maya/v1/chat/completions");
    } finally {
      await fake.close();
    }
  });

  it("refuses chat when NODE_ENV !== development and HERMES_PROFILE is empty", async () => {
    const fake = await startFakeHermesServer();
    try {
      const runtime = new HttpHermesRuntime({
        baseUrl: fake.baseUrl,
        apiKey: FAKE_HERMES_KEY,
        isExactDevelopment: false,
        defaultProfile: "",
      });

      const iter = runtime.streamChat({
        profile: "",
        messages: [{ role: "user", content: "Hi" }],
      });
      await expect(iter.next()).rejects.toThrow(HermesError);
    } finally {
      await fake.close();
    }
  });

  it("never exposes HERMES_API_KEY in errors or logs on upstream failure", async () => {
    const fake = await startFakeHermesServer();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const runtime = new HttpHermesRuntime({
        baseUrl: fake.baseUrl,
        apiKey: "wrong-key-secret-value",
        isExactDevelopment: true,
        defaultProfile: "",
      });

      const iter = runtime.streamChat({
        profile: "",
        messages: [{ role: "user", content: "Hi" }],
      });
      await expect(iter.next()).rejects.toThrow("Hermes rejected the request.");
      const allWarnings = warnSpy.mock.calls.flat().join(" ");
      expect(allWarnings).not.toContain("wrong-key-secret-value");
    } finally {
      warnSpy.mockRestore();
      await fake.close();
    }
  });
});

const OWNER_DB_URL = process.env.MIGRATION_DATABASE_URL;
const APP_DB_PASSWORD = process.env.MIBBO_APP_DB_PASSWORD;
const APP_DB_URL =
  process.env.DATABASE_URL ??
  (APP_DB_PASSWORD
    ? `postgresql://mibbo_app:${encodeURIComponent(APP_DB_PASSWORD)}@127.0.0.1:5432/mibbo`
    : undefined);

function extractCookieHeader(res: Response): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  return raw.map((c) => c.split(";")[0]).join("; ");
}

describe.skipIf(!OWNER_DB_URL || !APP_DB_URL)("Chat RLS, Maya seeding & threads RPC", () => {
  const ownerPool = createPgPool(OWNER_DB_URL!, { max: 2 });
  const appPool = createPgPool(APP_DB_URL!, { max: 5 });
  let fakeHermes: Awaited<ReturnType<typeof startFakeHermesServer>>;

  beforeAll(async () => {
    await runMigrations(OWNER_DB_URL!);
    await ownerPool.query(
      'TRUNCATE TABLE "messages", "conversations", "employees", "tenant_members", "tenants", "session", "account", "verification", "rateLimit", "user" CASCADE',
    );
    fakeHermes = await startFakeHermesServer();
  });

  afterAll(async () => {
    await fakeHermes?.close();
    await appPool.end();
    await ownerPool.end();
  });

  it("enforces cross-tenant RLS on conversations & messages and streams Hermes reply in development", async () => {
    const devEnv = loadEnv({
      NODE_ENV: "development",
      DATABASE_URL: APP_DB_URL,
      BETTER_AUTH_URL: "http://localhost:5174",
      WEB_ORIGIN: "http://localhost:5174",
      BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long-0002",
      AUTH_RATE_LIMIT_ENABLED: "false",
      REQUIRE_EMAIL_VERIFICATION: "false",
      SIGNUPS_ENABLED: "true",
      EMAIL_PROVIDER: "console",
      HERMES_BASE_URL: fakeHermes.baseUrl,
      HERMES_API_KEY: FAKE_HERMES_KEY,
      HERMES_PROFILE: "",
    });

    const { app } = createApp({
      env: devEnv,
      pool: appPool,
      checkBreachedPasswords: false,
      sendEmail: async () => undefined,
    });

    const signupA = await app.request("http://localhost:5174/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "chat-a@example.com",
        password: "StrongPassword123!",
        name: "Chat A",
      }),
    });
    expect(signupA.status).toBe(200);
    const cookieA = extractCookieHeader(signupA);

    const signupB = await app.request("http://localhost:5174/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "chat-b@example.com",
        password: "StrongPassword123!",
        name: "Chat B",
      }),
    });
    expect(signupB.status).toBe(200);
    const cookieB = extractCookieHeader(signupB);

    // Bootstrap A -> seeds Maya in development
    const bootA = await app.request("http://localhost:5174/rpc/bootstrap", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5174",
        Cookie: cookieA,
      },
      body: JSON.stringify({ json: {} }),
    });
    expect(bootA.status).toBe(200);
    const bootABody = (await bootA.json()) as {
      json: { me: { userId: string; spaceId: string }; bots: Array<{ id: string; name: string; threadId: string }> };
    };
    const maya = bootABody.json.bots.find((b) => b.name === "Maya");
    expect(maya).toBeDefined();
    expect(JSON.stringify(bootABody)).not.toContain(FAKE_HERMES_KEY);

    // Bootstrap B
    const bootB = await app.request("http://localhost:5174/rpc/bootstrap", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5174",
        Cookie: cookieB,
      },
      body: JSON.stringify({ json: {} }),
    });
    expect(bootB.status).toBe(200);
    const bootBBody = (await bootB.json()) as {
      json: { me: { userId: string; spaceId: string } };
    };

    // Send a message to Maya as A
    const sendRes = await app.request("http://localhost:5174/rpc/threads/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5174",
        Cookie: cookieA,
        "x-mibbo-tenant-id": bootABody.json.me.spaceId,
      },
      body: JSON.stringify({ json: { botId: maya!.id, text: "Hello Maya" } }),
    });
    expect(sendRes.status).toBe(200);

    // Wait briefly for async stream persistence
    await new Promise((r) => setTimeout(r, 200));

    const threadRes = await app.request("http://localhost:5174/rpc/threads/get", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5174",
        Cookie: cookieA,
        "x-mibbo-tenant-id": bootABody.json.me.spaceId,
      },
      body: JSON.stringify({ json: { botId: maya!.id } }),
    });
    expect(threadRes.status).toBe(200);
    const threadBody = (await threadRes.json()) as {
      json: { messages: Array<{ role: string; blocks: Array<{ text?: string }> }> };
    };
    expect(threadBody.json.messages.some((m) => m.role === "bot" && m.blocks[0]?.text === "Hello from Maya!")).toBe(true);
    expect(JSON.stringify(threadBody)).not.toContain(FAKE_HERMES_KEY);

    // Cross-tenant RLS isolation: B cannot see A's conversation or messages
    const bConvs = await withTenantTransaction(
      appPool,
      { userId: bootBBody.json.me.userId, tenantId: bootBBody.json.me.spaceId },
      async (client) => (await client.query(`select "id" from "conversations" where "id" = $1`, [maya!.threadId])).rows,
    );
    expect(bConvs).toHaveLength(0);

    const bMsgs = await withTenantTransaction(
      appPool,
      { userId: bootBBody.json.me.userId, tenantId: bootBBody.json.me.spaceId },
      async (client) => (await client.query(`select "id" from "messages" where "conversation_id" = $1`, [maya!.threadId])).rows,
    );
    expect(bMsgs).toHaveLength(0);

    // bots.create returns "not available yet"
    const createBotRes = await app.request("http://localhost:5174/rpc/bots/create", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5174",
        Cookie: cookieA,
        "x-mibbo-tenant-id": bootABody.json.me.spaceId,
      },
      body: JSON.stringify({ json: { name: "Bob", color: "#000000" } }),
    });
    expect(createBotRes.status).toBe(501);

    // Concurrent session claim: only one winner, both receive the same session id
    const ctxA = { userId: bootABody.json.me.userId, tenantId: bootABody.json.me.spaceId };
    const [claim1, claim2] = await Promise.all([
      claimConversationHermesSessionId(appPool, ctxA, maya!.threadId, "sess-race-1"),
      claimConversationHermesSessionId(appPool, ctxA, maya!.threadId, "sess-race-2"),
    ]);
    expect([claim1.won, claim2.won].filter(Boolean)).toHaveLength(1);
    expect(claim1.sessionId).toBe(claim2.sessionId);

    // Existing conversation with prior messages transfers context on first Hermes session creation
    await withTenantTransaction(appPool, ctxA, async (client) => {
      await client.query(`update "conversations" set "hermes_session_id" = null where "id" = $1`, [
        maya!.threadId,
      ]);
    });
    const sendWithHistory = await app.request("http://localhost:5174/rpc/threads/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5174",
        Cookie: cookieA,
        "x-mibbo-tenant-id": bootABody.json.me.spaceId,
      },
      body: JSON.stringify({ json: { botId: maya!.id, text: "Follow up" } }),
    });
    expect(sendWithHistory.status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    const lastHermesReq = fakeHermes.requests.at(-1);
    expect(lastHermesReq?.body).toContain("Hello Maya");
    expect(lastHermesReq?.body).toContain("Follow up");
  });
});

