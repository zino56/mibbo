import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HermesCliManager } from "./hermes/cli-manager.js";
import { HermesControlAdapter } from "./hermes/control-adapter.js";
import {
  HermesGatewayClient,
  validateProfileSlug,
  validateSessionId,
} from "./hermes/gateway-client.js";
import { hermesAdminRoutes } from "./routes/hermes-admin.js";

const FAKE_KEY = "hermes-control-test-key-secret-value";

async function startFakeGateway(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);

    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", platform: "hermes-agent", version: "0.23.6" }));
      return;
    }

    if (req.headers.authorization !== `Bearer ${FAKE_KEY}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    if (req.url === "/health/detailed") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ platforms: { api_server: { ok: true }, telegram: { ok: true } }, stored_runs: 3 }));
      return;
    }
    if (req.url === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          runtime: { mode: "server_agent", tool_execution: "server", split_runtime: false },
          features: { chat_completions: true, responses_api: true, skills_api: true, jobs_admin: false },
        }),
      );
      return;
    }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "hermes-agent" }] }));
      return;
    }
    if (req.url === "/v1/skills") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ skills: [{ name: "web-search", enabled: true }] }));
      return;
    }
    if (req.url === "/v1/toolsets") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ toolsets: [{ name: "web", enabled: true }] }));
      return;
    }
    if (req.url === "/api/jobs") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jobs: [] }));
      return;
    }
    if (req.url === "/api/sessions" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ sessions: [{ id: "sess-1", title: "Maya" }] }));
      return;
    }
    if (req.url === "/api/sessions" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "sess-created-1" }));
      return;
    }
    if (req.url === "/api/sessions/sess-created-1/chat/stream" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ delta: "Session " })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: "delta", content: "reply!" })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind fake gateway");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

describe("HermesControlAdapter (Phase 1)", () => {
  let fake: Awaited<ReturnType<typeof startFakeGateway>>;

  beforeAll(async () => {
    fake = await startFakeGateway();
  });

  afterAll(async () => {
    await fake.close();
  });

  it("validates profile slugs and session ids strictly", () => {
    expect(validateProfileSlug("maya-1")).toBe("maya-1");
    expect(validateProfileSlug("")).toBe("");
    expect(() => validateProfileSlug("../etc/passwd")).toThrow();
    expect(() => validateProfileSlug("foo;rm -rf")).toThrow();

    expect(validateSessionId("sess-123_abc")).toBe("sess-123_abc");
    expect(() => validateSessionId("")).toThrow();
    expect(() => validateSessionId("bad/session")).toThrow();
  });

  it("creates persistent Hermes sessions and streams replies via gateway client", async () => {
    const gw = new HermesGatewayClient({
      baseUrl: fake.baseUrl,
      apiKey: FAKE_KEY,
      isExactDevelopment: true,
    });

    const created = await gw.createSession({ title: "Maya chat" });
    expect(created.id).toBe("sess-created-1");

    const chunks: string[] = [];
    for await (const delta of gw.streamSessionChat({
      profile: "",
      sessionId: created.id,
      message: "Hello",
    })) {
      chunks.push(delta);
    }
    expect(chunks.join("")).toBe("Session reply!");
  });

  it("enforces CLI allowlist, argument validation, and operator authorization", async () => {
    const calls: Array<{ bin: string; args: readonly string[] }> = [];
    const cli = new HermesCliManager({
      runner: async (bin, args) => {
        calls.push({ bin, args });
        if (args[0] === "gateway") return { stdout: "Gateway is running (PID 123)\n", stderr: "" };
        if (args[0] === "config") return { stdout: "Config OK\n", stderr: "" };
        if (args[0] === "profile") return { stdout: "default\nmaya\n", stderr: "" };
        return { stdout: "", stderr: "" };
      },
    });

    await expect(
      cli.runAllowlisted("gateway.status", { userId: "u1", tenantRole: "member" }),
    ).rejects.toThrow("Operator authorization required.");

    await expect(
      cli.runAllowlisted("gateway.status", { userId: "u1", tenantRole: "owner" }, ["bad;arg"]),
    ).rejects.toThrow("Invalid Hermes CLI argument.");

    const summary = await cli.getReadOnlySummary({ userId: "u1", tenantRole: "owner" });
    expect(summary).toEqual({
      available: true,
      gatewayRunning: true,
      configOk: true,
      profilesCount: 2,
    });
    expect(calls).toHaveLength(3);
  });

  it("gates /api/admin/hermes/overview to owner/admin and omits secrets", async () => {
    const gw = new HermesGatewayClient({
      baseUrl: fake.baseUrl,
      apiKey: FAKE_KEY,
      isExactDevelopment: true,
    });
    const cli = new HermesCliManager({
      runner: async (_bin, args) => {
        if (args[0] === "gateway") return { stdout: "running\n", stderr: "" };
        if (args[0] === "config") return { stdout: "ok\n", stderr: "" };
        return { stdout: "default\n", stderr: "" };
      },
    });
    const adapter = new HermesControlAdapter({ gateway: gw, cli });

    let currentActor: { userId: string; tenantId: string; tenantRole: "owner" | "admin" | "member" } | null =
      null;

    const app = hermesAdminRoutes(
      (async () =>
        currentActor
          ? {
              actor: { ...currentActor, email: "a@example.com", name: "Admin" },
              sessionId: "s1",
            }
          : null) as never,
      adapter,
    );

    const unauth = await app.request("http://localhost/api/admin/hermes/overview");
    expect(unauth.status).toBe(401);

    currentActor = { userId: "u2", tenantId: "t1", tenantRole: "member" };
    const forbidden = await app.request("http://localhost/api/admin/hermes/overview");
    expect(forbidden.status).toBe(403);

    currentActor = { userId: "u1", tenantId: "t1", tenantRole: "owner" };
    const okRes = await app.request("http://localhost/api/admin/hermes/overview");
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      gateway: { ok: boolean; version: string; counts: { skills: number; toolsets: number } };
      cli: { available: boolean; gatewayRunning: boolean };
    };
    expect(body.gateway.ok).toBe(true);
    expect(body.gateway.version).toBe("0.23.6");
    expect(body.gateway.counts.skills).toBe(1);
    expect(body.gateway.counts.toolsets).toBe(1);
    expect(body.cli.available).toBe(true);
    expect(body.cli.gatewayRunning).toBe(true);
    expect(JSON.stringify(body)).not.toContain(FAKE_KEY);
  });

  it("throws HermesError on SSE error frames instead of succeeding", async () => {
    const errServer: Server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ delta: "partial " })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: "error", error: "upstream failure" })}\n\n`);
      res.end();
    });
    await new Promise<void>((r) => errServer.listen(0, "127.0.0.1", () => r()));
    const addr = errServer.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const gw = new HermesGatewayClient({
        baseUrl: url,
        apiKey: FAKE_KEY,
        isExactDevelopment: true,
      });
      const chunks: string[] = [];
      await expect(async () => {
        for await (const d of gw.streamSessionChat({
          profile: "",
          sessionId: "sess-1",
          message: "hi",
        })) {
          chunks.push(d);
        }
      }).rejects.toThrow("Hermes stream error.");
      expect(chunks).toEqual(["partial "]);
    } finally {
      await new Promise<void>((r) => errServer.close(() => r()));
    }
  });

  it("distinguishes missing session 404 (bounded recreate) from unsupported session API", async () => {
    let createCalls = 0;
    let streamCalls = 0;
    let chatCompletionsCalls = 0;
    const deletedSessions: string[] = [];

    const recoveryServer: Server = createServer(async (req, res) => {
      for await (const _ of req) {
        // drain
      }
      if (req.url === "/api/sessions" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ sessions: [] }));
        return;
      }
      if (req.url === "/api/sessions" && req.method === "POST") {
        createCalls += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: `sess-new-${createCalls}` }));
        return;
      }
      if (req.url?.startsWith("/api/sessions/") && req.method === "DELETE") {
        deletedSessions.push(req.url.split("/")[3] ?? "");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/api/sessions/sess-stale/chat/stream" && req.method === "POST") {
        streamCalls += 1;
        res.writeHead(404);
        res.end();
        return;
      }
      if (req.url === "/api/sessions/sess-new-1/chat/stream" && req.method === "POST") {
        streamCalls += 1;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ delta: "Recovered!" })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        chatCompletionsCalls += 1;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Fallback" } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => recoveryServer.listen(0, "127.0.0.1", () => r()));
    const addr = recoveryServer.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const gw = new HermesGatewayClient({
        baseUrl: url,
        apiKey: FAKE_KEY,
        isExactDevelopment: true,
      });

      expect(await gw.supportsSessions()).toBe(true);
      await expect(async () => {
        for await (const _ of gw.streamSessionChat({
          profile: "",
          sessionId: "sess-stale",
          message: "hi",
        })) {
          // noop
        }
      }).rejects.toMatchObject({ statusCode: 404 });

      const created = await gw.createSession({ title: "Recovery" });
      expect(created.id).toBe("sess-new-1");
      const out: string[] = [];
      for await (const d of gw.streamSessionChat({
        profile: "",
        sessionId: created.id,
        message: "hi",
      })) {
        out.push(d);
      }
      expect(out.join("")).toBe("Recovered!");
      expect(chatCompletionsCalls).toBe(0);
      expect(streamCalls).toBe(2);

      await gw.deleteSession({ sessionId: "sess-new-1" });
      expect(deletedSessions).toEqual(["sess-new-1"]);
    } finally {
      await new Promise<void>((r) => recoveryServer.close(() => r()));
    }
  });
});

