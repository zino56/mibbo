import { createServer, type Server } from "node:http";
import type { ProductEvent } from "@mibbo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { createPgPool } from "./db/pool.js";
import { withTenantTransaction } from "./db/rls.js";
import { loadEnv } from "./env.js";

const FAKE_HERMES_KEY = "hermes-test-secret-key-do-not-leak";
const TEST_OWNER_DB_URL = process.env.TEST_MIGRATION_DATABASE_URL;
const TEST_APP_DB_URL = process.env.TEST_DATABASE_URL;
const BASE_URL = "http://localhost:5174";

function databaseName(url: string): string {
  return new URL(url).pathname.replace(/^\/+/, "");
}

type FakeReply = {
  first: string;
  rest: string;
  gate?: Promise<void>;
  markFirst?: () => void;
};

async function startFakeHermesServer() {
  const replies: FakeReply[] = [];
  const requestBodies: string[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");

    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    if (req.url === "/v1/chat/completions" || req.url === "/p/maya/v1/chat/completions") {
      if (req.headers.authorization !== `Bearer ${FAKE_HERMES_KEY}`) {
        res.writeHead(401, { "Content-Type": "text/plain" });
        res.end("Unauthorized");
        return;
      }
      requestBodies.push(body);
      const reply = replies.shift() ?? { first: "Reply ", rest: "complete." };
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply.first } }] })}\n\n`);
      reply.markFirst?.();
      if (reply.gate) await reply.gate;
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply.rest } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind fake Hermes server");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    replies,
    requestBodies,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function extractCookieHeader(res: Response): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  return raw.map((cookie) => cookie.split(";")[0]).join("; ");
}

type RpcResponse<T> = { json: T };

function sseEvents(response: Response) {
  const events: ProductEvent[] = [];
  const waiters: Array<{
    predicate: (event: ProductEvent) => boolean;
    resolve: (event: ProductEvent) => void;
    reject: (error: Error) => void;
  }> = [];
  const decoder = new TextDecoder();
  const reader = response.body!.getReader();
  let buffer = "";

  const dispatch = (event: ProductEvent) => {
    events.push(event);
    for (let index = waiters.length - 1; index >= 0; index--) {
      const waiter = waiters[index]!;
      if (waiter.predicate(event)) {
        waiters.splice(index, 1);
        waiter.resolve(event);
      }
    }
  };

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        while (true) {
          const boundary = buffer.match(/\r?\n\r?\n/);
          if (!boundary || boundary.index === undefined) break;
          const block = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const data = block
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice("data:".length).trimStart())
            .join("\n");
          if (!data) continue;
          const parsed = JSON.parse(data) as ProductEvent | { json: ProductEvent };
          dispatch("json" in parsed ? parsed.json : parsed);
        }
      }
    } catch {
      // Cancelling the subscription closes the response stream.
    }
  })();

  return {
    events,
    waitFor(predicate: (event: ProductEvent) => boolean, timeoutMs = 5_000) {
      const existing = events.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise<ProductEvent>((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = waiters.findIndex((waiter) => waiter.resolve === onEvent);
          if (index !== -1) waiters.splice(index, 1);
          reject(new Error("Timed out waiting for subscription event"));
        }, timeoutMs);
        const onEvent = (event: ProductEvent) => {
          clearTimeout(timer);
          resolve(event);
        };
        waiters.push({ predicate, resolve: onEvent, reject });
      });
    },
    async close() {
      await reader.cancel().catch(() => undefined);
      await pump;
      for (const waiter of waiters.splice(0)) {
        waiter.reject(new Error("Subscription closed"));
      }
    },
  };
}

function userCreatedText(event: ProductEvent): string {
  if (event.type !== "thread.message.created" || event.payload?.role !== "user") return "";
  const blocks = (event.payload.blocks as Array<{ kind: string; text?: string }>) ?? [];
  return blocks
    .filter((block) => block.kind === "text")
    .map((block) => block.text ?? "")
    .join("");
}

const isolatedDatabase =
  Boolean(TEST_OWNER_DB_URL && TEST_APP_DB_URL) &&
  databaseName(TEST_OWNER_DB_URL!) !== "mibbo" &&
  databaseName(TEST_APP_DB_URL!) !== "mibbo";

describe.skipIf(!isolatedDatabase)("isolated PostgreSQL threads.send regression", () => {
  let ownerPool: ReturnType<typeof createPgPool>;
  let appPool: ReturnType<typeof createPgPool>;
  let fakeHermes: Awaited<ReturnType<typeof startFakeHermesServer>>;
  let app: ReturnType<typeof createApp>["app"];

  beforeAll(async () => {
    expect(TEST_OWNER_DB_URL).toBeTruthy();
    expect(TEST_APP_DB_URL).toBeTruthy();
    if (databaseName(TEST_OWNER_DB_URL!) === "mibbo" || databaseName(TEST_APP_DB_URL!) === "mibbo") {
      throw new Error("These tests require an isolated test database, never the mibbo database.");
    }
    await runMigrations(TEST_OWNER_DB_URL!);
    ownerPool = createPgPool(TEST_OWNER_DB_URL!, { max: 2 });
    appPool = createPgPool(TEST_APP_DB_URL!, { max: 5 });
    await ownerPool.query(
      'TRUNCATE TABLE "messages", "conversations", "employees", "tenant_members", "tenants", "session", "account", "verification", "rateLimit", "user" CASCADE',
    );
    fakeHermes = await startFakeHermesServer();
    const env = loadEnv({
      NODE_ENV: "development",
      DATABASE_URL: TEST_APP_DB_URL!,
      BETTER_AUTH_URL: BASE_URL,
      WEB_ORIGIN: BASE_URL,
      BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long-0003",
      AUTH_RATE_LIMIT_ENABLED: "false",
      REQUIRE_EMAIL_VERIFICATION: "false",
      SIGNUPS_ENABLED: "true",
      EMAIL_PROVIDER: "console",
      HERMES_BASE_URL: fakeHermes.baseUrl,
      HERMES_API_KEY: FAKE_HERMES_KEY,
      HERMES_PROFILE: "",
    });
    ({ app } = createApp({
      env,
      pool: appPool,
      checkBreachedPasswords: false,
      sendEmail: async () => undefined,
    }));
  });

  afterAll(async () => {
    await fakeHermes?.close();
    await appPool?.end();
    await ownerPool?.end();
  });

  it("keeps one stored user message across live events, receipts, reconnect, refresh, and retries", async () => {
    const signup = await app.request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL },
      body: JSON.stringify({
        email: "threads-send-test@example.com",
        password: "StrongPassword123!",
        name: "Thread Test",
      }),
    });
    expect(signup.status).toBe(200);
    const cookie = extractCookieHeader(signup);

    const bootstrapRes = await app.request(`${BASE_URL}/rpc/bootstrap`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: BASE_URL,
        Cookie: cookie,
      },
      body: JSON.stringify({ json: {} }),
    });
    expect(bootstrapRes.status).toBe(200);
    const boot = (await bootstrapRes.json()) as RpcResponse<{
      me: { userId: string; spaceId: string };
      bots: Array<{ id: string; name: string; threadId: string }>;
    }>;
    const { spaceId } = boot.json.me;
    const maya = boot.json.bots.find((bot) => bot.name === "Maya");
    expect(maya).toBeDefined();
    const botId = maya!.id;

    const rpc = async <T>(
      path: string,
      body: unknown,
    ): Promise<T> => {
      const res = await app.request(`${BASE_URL}/rpc/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: BASE_URL,
          Cookie: cookie,
          "x-mibbo-tenant-id": spaceId,
        },
        body: JSON.stringify({ json: body }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as RpcResponse<T>).json;
    };

    const openSubscription = async (cursor: number) => {
      const abort = new AbortController();
      const res = await app.request(`${BASE_URL}/rpc/threads/subscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: BASE_URL,
          Cookie: cookie,
          "x-mibbo-tenant-id": spaceId,
        },
        body: JSON.stringify({ json: { botId, cursor } }),
        signal: abort.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const stream = sseEvents(res);
      return {
        ...stream,
        abort: () => abort.abort(),
      };
    };

    type SendReceipt = { taskId: string; runId: string; seq: number };
    const send = (text: string, clientNonce: string) =>
      rpc<SendReceipt>("threads/send", {
        botId,
        text,
        clientNonce,
        imageHandling: "confirm",
      });
    type Snapshot = {
      threadId: string;
      cursor: number;
      messages: Array<{
        id: string;
        seq: number;
        role: string;
        blocks: Array<{ kind: string; text?: string }>;
      }>;
    };
    const getThread = () => rpc<Snapshot>("threads/get", { botId });
    const messageText = (message: Snapshot["messages"][number]) =>
      message.blocks
        .filter((block) => block.kind === "text")
        .map((block) => block.text ?? "")
        .join("");

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstChunkWritten!: () => void;
    const firstWritten = new Promise<void>((resolve) => {
      firstChunkWritten = resolve;
    });
    fakeHermes.replies.push(
      {
        first: "One ",
        rest: "complete!",
        gate: firstGate,
        markFirst: firstChunkWritten,
      },
      { first: "Two ", rest: "complete!" },
      { first: "Three ", rest: "complete!" },
      { first: "Four ", rest: "complete!" },
    );

    const subscriptionA = await openSubscription(0);
    try {
      const first = await send("first question", "nonce-1");
      await firstWritten;
      await subscriptionA.waitFor(
        (event) => event.type === "thread.progress" && event.runId === first.runId,
      );

      // Progress advanced the event-bus cursor past the stored message seq. The
      // next send's receipt must still use its stored messages.seq.
      const second = await send("second question", "nonce-2");
      expect(second.seq).toBe(2);
      const secondCreated = await subscriptionA.waitFor(
        (event) => userCreatedText(event) === "second question",
      );
      expect(secondCreated.payload?.seq).toBe(second.seq);
      expect(secondCreated.seq).not.toBe(second.seq);

      releaseFirst();
      await subscriptionA.waitFor(
        (event) => event.type === "run.completed" && event.runId === first.runId,
      );
      await subscriptionA.waitFor(
        (event) => event.type === "run.completed" && event.runId === second.runId,
      );

      const firstCreated = subscriptionA.events.find(
        (event) => userCreatedText(event) === "first question",
      );
      expect(firstCreated?.payload?.seq).toBe(first.seq);

      const firstRefresh = await getThread();
      expect(firstRefresh.messages.filter((message) => message.role === "user")).toHaveLength(2);
      expect(firstRefresh.messages.filter((message) => message.role === "bot")).toHaveLength(2);
      const storedById = new Map(firstRefresh.messages.map((message) => [message.id, message]));
      for (const event of subscriptionA.events) {
        if (event.type !== "thread.message.created") continue;
        const messageId = String(event.payload?.messageId ?? "");
        expect(storedById.get(messageId)?.seq).toBe(event.payload?.seq);
      }
    } finally {
      releaseFirst();
      await subscriptionA.close();
    }

    const refreshed = await getThread();
    const subscriptionB = await openSubscription(refreshed.cursor);
    try {
      const third = await send("third question", "nonce-3");
      const thirdMessage = refreshed.messages.find(
        (message) => message.role === "user" && messageText(message) === "third question",
      );
      expect(thirdMessage).toBeUndefined();
      const thirdCreated = await subscriptionB.waitFor(
        (event) => userCreatedText(event) === "third question",
      );
      expect(thirdCreated.payload?.seq).toBe(third.seq);
      await subscriptionB.waitFor(
        (event) => event.type === "run.completed" && event.runId === third.runId,
      );
      const thirdRefresh = await getThread();
      const storedThird = thirdRefresh.messages.find(
        (message) => message.role === "user" && messageText(message) === "third question",
      );
      expect(storedThird?.seq).toBe(third.seq);
      expect(
        thirdRefresh.messages.filter(
          (message) => message.role === "user" && messageText(message) === "third question",
        ),
      ).toHaveLength(1);

      // Retrying the same nonce replays the stored receipt without another row,
      // another live event, or another Hermes run.
      const hermesCallsBeforeReplay = fakeHermes.requestBodies.length;
      const eventsBeforeReplay = subscriptionB.events.length;
      const replay = await send("third question", "nonce-3");
      expect(replay).toEqual(third);
      expect(fakeHermes.requestBodies).toHaveLength(hermesCallsBeforeReplay);
      expect(subscriptionB.events).toHaveLength(eventsBeforeReplay);
      const afterReplay = await getThread();
      expect(
        afterReplay.messages.filter(
          (message) => message.role === "user" && messageText(message) === "third question",
        ),
      ).toHaveLength(1);

      // Concurrent retries of one new nonce race into the unique constraint; both
      // return the winner's receipt and only one user row is written.
      const hermesCallsBeforeRace = fakeHermes.requestBodies.length;
      const [raceA, raceB] = await Promise.all([
        send("fourth question", "nonce-4"),
        send("fourth question", "nonce-4"),
      ]);
      expect(raceA).toEqual(raceB);
      const fourthCreated = await subscriptionB.waitFor(
        (event) => userCreatedText(event) === "fourth question",
      );
      expect(fourthCreated.payload?.seq).toBe(raceA.seq);
      await subscriptionB.waitFor(
        (event) => event.type === "run.completed" && event.runId === raceA.runId,
      );
      // Background Hermes execution runs asynchronously; after run.completed it must have executed exactly once.
      expect(fakeHermes.requestBodies).toHaveLength(hermesCallsBeforeRace + 1);
      expect(
        subscriptionB.events.filter(
          (event) => userCreatedText(event) === "fourth question",
        ),
      ).toHaveLength(1);

      const finalSnapshot = await getThread();
      const userMessages = finalSnapshot.messages.filter((message) => message.role === "user");
      expect(userMessages.map(messageText)).toEqual([
        "first question",
        "second question",
        "third question",
        "fourth question",
      ]);
      expect(new Set(userMessages.map((message) => message.seq)).size).toBe(4);
      expect(new Set(finalSnapshot.messages.map((message) => message.id)).size).toBe(
        finalSnapshot.messages.length,
      );
    } finally {
      await subscriptionB.close();
    }

    const finalRows = await withTenantTransaction(
      appPool,
      { userId: boot.json.me.userId, tenantId: spaceId },
      async (client) =>
        client.query<{
          role: string;
          blocks: Array<{ kind: string; text?: string }>;
          client_nonce: string | null;
        }>(`select "role", "blocks", "client_nonce" from "messages" order by "seq"`),
    );
    const storedUsers = finalRows.rows.filter((row) => row.role === "user");
    expect(storedUsers.map((row) => row.client_nonce)).toEqual([
      "nonce-1",
      "nonce-2",
      "nonce-3",
      "nonce-4",
    ]);
    expect(storedUsers.map((row) => row.blocks[0]?.text)).toEqual([
      "first question",
      "second question",
      "third question",
      "fourth question",
    ]);
    expect(finalRows.rows.filter((row) => row.role === "bot")).toHaveLength(4);
    expect(fakeHermes.requestBodies).toHaveLength(4);
  });
});
