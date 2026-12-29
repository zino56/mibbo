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

  it("enforces CLI allowlist, minimal env, and operator authorization", async () => {
    const calls: Array<{ bin: string; args: readonly string[]; env: NodeJS.ProcessEnv }> = [];
    process.env.HERMES_API_KEY = "do-not-pass-to-cli";
    const cli = new HermesCliManager({
      hermesHome: "/data/home/.hermes",
      runner: async (bin, args, options) => {
        calls.push({ bin, args, env: options.env });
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
      cli.runAllowlisted("bad.cmd" as never, { userId: "u1", tenantRole: "owner" }),
    ).rejects.toThrow("Disallowed Hermes CLI command.");

    const summary = await cli.getReadOnlySummary({ userId: "u1", tenantRole: "owner" });
    expect(summary).toEqual({
      available: true,
      gatewayRunning: true,
      configOk: true,
      profilesCount: 2,
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.env.HERMES_HOME).toBe("/data/home/.hermes");
    expect(calls[0]?.env.HERMES_API_KEY).toBeUndefined();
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

    let currentActor: {
      userId: string;
      email: string;
      emailVerified: boolean;
      tenantId: string;
      tenantRole: "owner" | "admin" | "member";
    } | null = null;

    const app = hermesAdminRoutes(
      (async () =>
        currentActor
          ? {
              actor: { ...currentActor, name: "Admin" },
              sessionId: "s1",
            }
          : null) as never,
      adapter,
      { deploymentOperatorEmails: ["operator@example.com"], nodeEnv: "production" },
    );

    const unauth = await app.request("http://localhost/api/admin/hermes/overview");
    expect(unauth.status).toBe(401);

    currentActor = { userId: "u2", email: "member@example.com", emailVerified: true, tenantId: "t1", tenantRole: "member" };
    const forbiddenMember = await app.request("http://localhost/api/admin/hermes/overview");
    expect(forbiddenMember.status).toBe(403);

    // Tenant owner who is NOT a deployment operator must also be rejected (403)
    currentActor = { userId: "u3", email: "tenant-owner@example.com", emailVerified: true, tenantId: "t1", tenantRole: "owner" };
    const forbiddenTenantOwner = await app.request("http://localhost/api/admin/hermes/overview");
    expect(forbiddenTenantOwner.status).toBe(403);

    // Unverified operator email in production must be rejected (403)
    currentActor = { userId: "u4", email: "operator@example.com", emailVerified: false, tenantId: "t1", tenantRole: "owner" };
    const forbiddenUnverified = await app.request("http://localhost/api/admin/hermes/overview");
    expect(forbiddenUnverified.status).toBe(403);

    currentActor = { userId: "u1", email: "operator@example.com", emailVerified: true, tenantId: "t1", tenantRole: "owner" };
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

  it("parses native Hermes v0.23.6 SSE events (assistant.delta, tool.progress, assistant.completed, run.failed)", async () => {
    const sseServer: Server = createServer((req, res) => {
      if (req.url === "/api/sessions/sess-v23/chat/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: tool.progress\n");
        res.write(`data: ${JSON.stringify({ tool: "web_search", status: "running", delta: "DO_NOT_LEAK" })}\n\n`);
        res.write("event: tool.started\n");
        res.write(`data: ${JSON.stringify({ tool_name: "web_search", text: "DO_NOT_LEAK" })}\n\n`);
        res.write("event: assistant.commentary\n");
        res.write(`data: ${JSON.stringify({ text: "DO_NOT_LEAK_COMMENTARY" })}\n\n`);
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ delta: "Hello " })}\n\n`);
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ text: "world!" })}\n\n`);
        res.write("event: assistant.completed\n");
        res.write(`data: ${JSON.stringify({ content: "Hello world!" })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      if (req.url === "/api/sessions/sess-completed-only/chat/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: assistant.completed\n");
        res.write(`data: ${JSON.stringify({ content: "Final only" })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      if (req.url === "/api/sessions/sess-fail/chat/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ delta: "partial " })}\n\n`);
        res.write("event: run.failed\n");
        res.write(`data: ${JSON.stringify({ message: "boom" })}\n\n`);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => sseServer.listen(0, "127.0.0.1", () => r()));
    const addr = sseServer.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const gw = new HermesGatewayClient({
        baseUrl: url,
        apiKey: FAKE_KEY,
        isExactDevelopment: true,
      });

      const chunks: string[] = [];
      for await (const d of gw.streamSessionChat({
        profile: "",
        sessionId: "sess-v23",
        message: "hi",
      })) {
        chunks.push(d);
      }
      expect(chunks.join("")).toBe("Hello world!");

      const completedOnly: string[] = [];
      for await (const d of gw.streamSessionChat({
        profile: "",
        sessionId: "sess-completed-only",
        message: "hi",
      })) {
        completedOnly.push(d);
      }
      expect(completedOnly.join("")).toBe("Final only");

      await expect(async () => {
        for await (const _ of gw.streamSessionChat({
          profile: "",
          sessionId: "sess-fail",
          message: "hi",
        })) {
          // noop
        }
      }).rejects.toThrow("Hermes stream error.");
    } finally {
      await new Promise<void>((r) => sseServer.close(() => r()));
    }
  });

  it("parses Hermes 0.23.6 { data: [...] } envelopes and handles malformed payloads safely", async () => {
    const envServer: Server = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/api/sessions") {
        res.end(
          JSON.stringify({
            data: Array.from({ length: 12 }, (_, i) => ({ id: `s-${i + 1}`, title: `Session ${i + 1}` })),
          }),
        );
        return;
      }
      if (req.url === "/v1/skills") {
        res.end(
          JSON.stringify({
            data: Array.from({ length: 54 }, (_, i) => ({ name: `skill-${i + 1}`, enabled: true })),
          }),
        );
        return;
      }
      if (req.url === "/v1/toolsets") {
        res.end(
          JSON.stringify({
            data: Array.from({ length: 27 }, (_, i) => ({ name: `toolset-${i + 1}`, enabled: true })),
          }),
        );
        return;
      }
      if (req.url === "/api/jobs") {
        res.end(JSON.stringify({ unexpected: "not-an-array" }));
        return;
      }
      res.end("{}");
    });

    await new Promise<void>((r) => envServer.listen(0, "127.0.0.1", () => r()));
    const addr = envServer.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const gw = new HermesGatewayClient({
        baseUrl: url,
        apiKey: FAKE_KEY,
        isExactDevelopment: true,
      });
      expect(await gw.listSessions()).toHaveLength(12);
      expect(await gw.listSkills()).toHaveLength(54);
      expect(await gw.listToolsets()).toHaveLength(27);
      expect(await gw.listJobs()).toEqual([]);
    } finally {
      await new Promise<void>((r) => envServer.close(() => r()));
    }
  });

  it("handles run.queued by throwing HermesQueuedError and continuing via /v1/runs/{id}/events", async () => {
    const qServer: Server = createServer((req, res) => {
      if (req.url === "/api/sessions/sess-q/chat/stream") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: run.queued\n");
        res.write(`data: ${JSON.stringify({ status: "queued", run_id: "run-q-1" })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      if (req.url === "/v1/runs/run-q-1/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ delta: "Queued " })}\n\n`);
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ delta: "resolved!" })}\n\n`);
        res.write("event: run.completed\n");
        res.write(`data: ${JSON.stringify({ status: "completed" })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      if (req.url === "/v1/runs/run-cancel/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: run.cancelled\n");
        res.write(`data: ${JSON.stringify({ status: "cancelled" })}\n\n`);
        res.end();
        return;
      }
      if (req.url === "/v1/runs/run-fail/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ delta: "partial " })}\n\n`);
        res.write("event: run.failed\n");
        res.write(`data: ${JSON.stringify({ error: "boom" })}\n\n`);
        res.end();
        return;
      }
      if (req.url === "/v1/runs/run-drop/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.flushHeaders();
        res.write("event: assistant.delta\n");
        res.write(`data: ${JSON.stringify({ delta: "truncated" })}\n\n`);
        setTimeout(() => res.socket?.destroy(), 15);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => qServer.listen(0, "127.0.0.1", () => r()));
    const addr = qServer.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const gw = new HermesGatewayClient({
        baseUrl: url,
        apiKey: FAKE_KEY,
        isExactDevelopment: true,
      });

      let caughtRunId: string | undefined;
      try {
        for await (const _ of gw.streamSessionChat({
          profile: "",
          sessionId: "sess-q",
          message: "hi",
        })) {
          // noop
        }
      } catch (err) {
        if (err && typeof err === "object" && "runId" in err) {
          caughtRunId = (err as { runId?: string }).runId;
        }
      }
      expect(caughtRunId).toBe("run-q-1");

      const resumed: string[] = [];
      for await (const d of gw.streamRunEvents({ runId: caughtRunId! })) {
        resumed.push(d);
      }
      expect(resumed.join("")).toBe("Queued resolved!");

      await expect(async () => {
        for await (const _ of gw.streamRunEvents({ runId: "run-cancel" })) {
          // noop
        }
      }).rejects.toThrow("Hermes run was cancelled.");

      await expect(async () => {
        for await (const _ of gw.streamRunEvents({ runId: "run-fail" })) {
          // noop
        }
      }).rejects.toThrow("Hermes stream error.");

      await expect(async () => {
        for await (const _ of gw.streamRunEvents({ runId: "run-drop" })) {
          // noop
        }
      }).rejects.toThrow("Hermes stream interrupted.");
    } finally {
      await new Promise<void>((r) => qServer.close(() => r()));
    }
  });
});

