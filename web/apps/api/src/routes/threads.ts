import { resolveBusiness } from "../hermes/business.js";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ProductEvent, ThreadMessage, ThreadSnapshot } from "@mibbo/contracts";
import { ORPCError } from "@orpc/server";
import type { Pool } from "pg";
import {
  claimConversationHermesSessionId,
  clearConversationHermesSessionId,
  getConversationHermesSessionId,
  getEmployeeChatTarget,
} from "../db/employees.js";
import { type TenantContext, withTenantTransaction } from "../db/rls.js";
import {
  HermesCancelledError,
  HermesError,
  HermesQueuedError,
  type HermesChatMessage,
  type HermesRuntime,
} from "../hermes/runtime.js";
import { os, requireTenant } from "./context.js";

export const MAX_MESSAGE_LENGTH = 16_000;
export const MAX_HISTORY_MESSAGES = 40;
export const CHAT_TIMEOUT_MS = 120_000;
export const RATE_LIMIT_MAX_SENDS = 20;
export const RATE_LIMIT_WINDOW_MS = 60_000;

interface StoredMessageRow {
  id: string;
  conversation_id: string;
  seq: number;
  role: "user" | "bot" | "system";
  blocks: ThreadMessage["blocks"];
  author_user_id: string | null;
  author_name: string | null;
  run_id: string | null;
  created_at: Date;
}

interface SendReceiptRow {
  seq: number;
  send_run_id: string | null;
}

function toThreadMessage(row: StoredMessageRow, botId: string): ThreadMessage {
  return {
    id: row.id,
    threadId: row.conversation_id,
    seq: row.seq,
    role: row.role,
    blocks: row.blocks,
    ...(row.role === "bot" ? { botId } : {}),
    ...(row.author_user_id && row.author_name
      ? { author: { id: row.author_user_id, name: row.author_name } }
      : {}),
    ...(row.run_id ? { runId: row.run_id } : {}),
    createdAt: row.created_at.toISOString(),
  };
}

function extractPlainText(blocks: ThreadMessage["blocks"]): string {
  return blocks
    .filter((b): b is Extract<ThreadMessage["blocks"][number], { kind: "text" }> => b.kind === "text")
    .map((b) => b.text)
    .join("\n");
}

export class ThreadEventBus {
  private readonly emitter = new EventEmitter();
  private readonly seqByThread = new Map<string, number>();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  nextSeq(threadId: string, floorSeq = 0): number {
    const prev = this.seqByThread.get(threadId) ?? 0;
    const next = Math.max(prev, floorSeq) + 1;
    this.seqByThread.set(threadId, next);
    return next;
  }

  currentCursor(threadId: string, dbSeq: number): number {
    return Math.max(dbSeq, this.seqByThread.get(threadId) ?? 0);
  }

  emit(threadId: string, event: ProductEvent): void {
    this.emitter.emit(threadId, event);
  }

  subscribe(threadId: string, listener: (event: ProductEvent) => void): () => void {
    this.emitter.on(threadId, listener);
    return () => {
      this.emitter.off(threadId, listener);
    };
  }
}

export class SendRateLimiter {
  private readonly hits = new Map<string, number[]>();

  check(userId: string, now = Date.now()): void {
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const recent = (this.hits.get(userId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= RATE_LIMIT_MAX_SENDS) {
      throw new ORPCError("TOO_MANY_REQUESTS", {
        message: "Rate limit exceeded. Please wait before sending more messages.",
      });
    }
    recent.push(now);
    this.hits.set(userId, recent);
  }
}

async function loadRecentMessages(
  pool: Pool,
  ctx: TenantContext,
  conversationId: string,
  botId: string,
  limit = MAX_HISTORY_MESSAGES,
  beforeSeq?: number,
): Promise<{ messages: ThreadMessage[]; olderCursor: number | null }> {
  return withTenantTransaction(pool, ctx, async (client) => {
    const { rows } = await client.query<StoredMessageRow>(
      `select "id", "conversation_id", "seq", "role", "blocks",
              "author_user_id", "author_name", "run_id", "created_at"
       from "messages"
       where "conversation_id" = $1
         and ($2::integer is null or "seq" < $2)
       order by "seq" desc
       limit $3`,
      [conversationId, beforeSeq ?? null, limit + 1],
    );
    const hasOlder = rows.length > limit;
    const pageRows = (hasOlder ? rows.slice(0, limit) : rows).reverse();
    const olderCursor = hasOlder && pageRows[0] ? pageRows[0].seq : null;
    return {
      messages: pageRows.map((r) => toThreadMessage(r, botId)),
      olderCursor,
    };
  });
}

async function appendMessage(
  pool: Pool,
  ctx: TenantContext,
  input: {
    conversationId: string;
    role: "user" | "bot" | "system";
    text: string;
    authorUserId?: string;
    authorName?: string;
    runId?: string;
    sendRunId?: string;
    clientNonce?: string;
  },
): Promise<{ message: StoredMessageRow; dbSeq: number }> {
  return withTenantTransaction(pool, ctx, async (client) => {
    const seqRes = await client.query<{ seq: number }>(
      `update "conversations"
       set "seq" = "seq" + 1, "updated_at" = CURRENT_TIMESTAMP
       where "id" = $1
       returning "seq"`,
      [input.conversationId],
    );
    const seq = seqRes.rows[0]?.seq;
    if (seq === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Conversation not found." });
    }
    const blocks = [{ kind: "text", text: input.text }];
    const msgRes = await client.query<StoredMessageRow>(
      `insert into "messages"
         ("tenant_id", "conversation_id", "seq", "role", "blocks", "author_user_id", "author_name", "run_id", "send_run_id", "client_nonce")
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
       returning "id", "conversation_id", "seq", "role", "blocks",
                 "author_user_id", "author_name", "run_id", "created_at"`,
      [
        ctx.tenantId,
        input.conversationId,
        seq,
        input.role,
        JSON.stringify(blocks),
        input.authorUserId ?? null,
        input.authorName ?? null,
        input.runId ?? null,
        input.sendRunId ?? null,
        input.clientNonce ?? null,
      ],
    );
    return { message: msgRes.rows[0]!, dbSeq: seq };
  });
}

async function findMessageByClientNonce(
  pool: Pool,
  ctx: TenantContext,
  conversationId: string,
  clientNonce: string,
): Promise<SendReceiptRow | null> {
  return withTenantTransaction(pool, ctx, async (client) => {
    const { rows } = await client.query<SendReceiptRow>(
      `select "seq", "send_run_id"
       from "messages"
       where "conversation_id" = $1 and "client_nonce" = $2
       limit 1`,
      [conversationId, clientNonce],
    );
    return rows[0] ?? null;
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  );
}

function replayReceipt(message: SendReceiptRow) {
  if (!message.send_run_id) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Stored message is missing its send receipt.",
    });
  }
  return {
    taskId: message.send_run_id,
    runId: message.send_run_id,
    seq: message.seq,
  };
}

export function createThreadsHandlers(deps: {
  hermes: HermesRuntime;
  eventBus?: ThreadEventBus;
  rateLimiter?: SendRateLimiter;
  isExactDevelopment: boolean;
  runtimeDir?: string;
  hermesProfile: string;
}) {
  const bus = deps.eventBus ?? new ThreadEventBus();
  const rateLimiter = deps.rateLimiter ?? new SendRateLimiter();
  const inFlightSessionCreate = new Map<string, Promise<string | null>>();
  const conversationSendQueue = new Map<string, Promise<void>>();

  const serializeConversationSend = (conversationId: string, task: () => Promise<void>) => {
    const prev = conversationSendQueue.get(conversationId) ?? Promise.resolve();
    const next = prev.then(task, task).finally(() => {
      if (conversationSendQueue.get(conversationId) === next) {
        conversationSendQueue.delete(conversationId);
      }
    });
    conversationSendQueue.set(conversationId, next);
    return next;
  };

  const ensureHermesSession = async (
    hermes: HermesRuntime,
    pool: Pool,
    ctx: TenantContext,
    conversationId: string,
    profile: string,
    initialSessionId: string | null,
  ): Promise<{ sessionId: string | null; createdNow: boolean }> => {
    if (initialSessionId) return { sessionId: initialSessionId, createdNow: false };
    if (!hermes.createSession) return { sessionId: null, createdNow: false };

    const existingPromise = inFlightSessionCreate.get(conversationId);
    if (existingPromise) {
      const sid = await existingPromise;
      return { sessionId: sid, createdNow: false };
    }

    let createdHere = false;
    const pending = (async (): Promise<string | null> => {
      const dbExisting = await getConversationHermesSessionId(pool, ctx, conversationId);
      if (dbExisting) return dbExisting;

      let candidateId: string;
      try {
        const created = await hermes.createSession!({
          profile,
          title: `Mibbo ${conversationId.slice(0, 8)}`,
        });
        candidateId = created.id;
      } catch (err) {
        if (err instanceof HermesError && err.statusCode === 404) {
          const supported = hermes.supportsSessions
            ? await hermes.supportsSessions(profile).catch(() => false)
            : false;
          if (!supported) {
            console.warn(
              `[chat] session-api-unsupported tenant=${ctx.tenantId} thread=${conversationId}`,
            );
            return null;
          }
        }
        throw err;
      }

      const claimed = await claimConversationHermesSessionId(
        pool,
        ctx,
        conversationId,
        candidateId,
      );
      if (!claimed.won && hermes.deleteSession) {
        await hermes
          .deleteSession({ profile, sessionId: candidateId })
          .catch(() => undefined);
      }
      createdHere = claimed.won;
      return claimed.sessionId;
    })().finally(() => {
      inFlightSessionCreate.delete(conversationId);
    });

    inFlightSessionCreate.set(conversationId, pending);
    const sid = await pending;
    return { sessionId: sid, createdNow: createdHere };
  };

  const resolveTarget = async (
    pool: Pool,
    ctx: TenantContext,
    botId: string | undefined,
  ) => {
    if (!botId) {
      throw new ORPCError("BAD_REQUEST", { message: "botId is required." });
    }
    const target = await getEmployeeChatTarget(pool, ctx, botId);
    if (!target) {
      throw new ORPCError("NOT_FOUND", { message: "Employee not found." });
    }
    return target;
  };

  const head = os.threads.head.use(requireTenant).handler(async ({ context, input }) => {
    const ctx = { userId: context.actor.userId, tenantId: context.tenantId };
    const target = await resolveTarget(context.pool, ctx, input.botId);
    return {
      threadId: target.conversationId,
      cursor: bus.currentCursor(target.conversationId, target.seq),
    };
  });

  const get = os.threads.get
    .use(requireTenant)
    .handler(async ({ context, input }): Promise<ThreadSnapshot> => {
      const ctx = { userId: context.actor.userId, tenantId: context.tenantId };
      const target = await resolveTarget(context.pool, ctx, input.botId);
      const { messages, olderCursor } = await loadRecentMessages(
        context.pool,
        ctx,
        target.conversationId,
        target.employeeId,
      );
      return {
        threadId: target.conversationId,
        cursor: bus.currentCursor(target.conversationId, target.seq),
        messages,
        olderCursor,
        botId: target.employeeId,
        run: null,
        activeRuns: [],
      };
    });

  const messages = os.threads.messages.use(requireTenant).handler(async ({ context, input }) => {
    const ctx = { userId: context.actor.userId, tenantId: context.tenantId };
    const target = await resolveTarget(context.pool, ctx, input.botId);
    const page = await loadRecentMessages(
      context.pool,
      ctx,
      target.conversationId,
      target.employeeId,
      MAX_HISTORY_MESSAGES,
      input.before,
    );
    return {
      threadId: target.conversationId,
      messages: page.messages,
      olderCursor: page.olderCursor,
    };
  });

  const send = os.threads.send.use(requireTenant).handler(async ({ context, input }) => {
    const text = (input.text ?? "").trim();
    if (!text) {
      throw new ORPCError("BAD_REQUEST", { message: "Message text is required." });
    }
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new ORPCError("BAD_REQUEST", {
        message: `Message exceeds ${MAX_MESSAGE_LENGTH} character limit.`,
      });
    }

    const ctx = { userId: context.actor.userId, tenantId: context.tenantId };
    const target = await resolveTarget(context.pool, ctx, input.botId);

    // A retry with the same nonce is the same send: return its stored message
    // receipt without writing another row, emitting another event, or running Hermes again.
    if (input.clientNonce) {
      const existing = await findMessageByClientNonce(
        context.pool,
        ctx,
        target.conversationId,
        input.clientNonce,
      );
      if (existing) return replayReceipt(existing);
    }

    const resolve = () => resolveBusiness(context.pool, ctx, target.employeeId, deps.runtimeDir);
    const binding = await resolve().catch(() => {
      throw new ORPCError("PRECONDITION_FAILED", { message: "Employee runtime unavailable." });
    });
    if (!binding && (!deps.isExactDevelopment || target.employeeName !== "Maya")) {
      throw new ORPCError("PRECONDITION_FAILED", { message: "Employee provisioning required." });
    }
    rateLimiter.check(context.actor.userId);
    if (binding) await binding.check().catch(() => {
      throw new ORPCError("PRECONDITION_FAILED", { message: "Employee runtime check failed." });
    });
    const runId = randomUUID();

    let userMsg: StoredMessageRow;
    let dbSeq: number;
    try {
      const appended = await appendMessage(context.pool, ctx, {
        conversationId: target.conversationId,
        role: "user",
        text,
        authorUserId: context.actor.userId,
        authorName: context.actor.name,
        sendRunId: runId,
        clientNonce: input.clientNonce,
      });
      userMsg = appended.message;
      dbSeq = appended.dbSeq;
    } catch (error) {
      if (input.clientNonce && isUniqueViolation(error)) {
        const existing = await findMessageByClientNonce(
          context.pool,
          ctx,
          target.conversationId,
          input.clientNonce,
        );
        if (existing) return replayReceipt(existing);
      }
      throw error;
    }

    const userEventSeq = bus.nextSeq(target.conversationId, dbSeq - 1);
    const createdAt = userMsg.created_at.toISOString();

    bus.emit(target.conversationId, {
      id: randomUUID(),
      spaceId: context.tenantId,
      threadId: target.conversationId,
      botId: target.employeeId,
      seq: userEventSeq,
      type: "thread.message.created",
      createdAt,
      payload: {
        messageId: userMsg.id,
        seq: userMsg.seq,
        role: "user",
        blocks: userMsg.blocks,
        author: { id: context.actor.userId, name: context.actor.name },
      },
    });

    const runStartSeq = bus.nextSeq(target.conversationId, dbSeq);
    bus.emit(target.conversationId, {
      id: randomUUID(),
      spaceId: context.tenantId,
      threadId: target.conversationId,
      botId: target.employeeId,
      seq: runStartSeq,
      type: "run.started",
      runId,
      createdAt: new Date().toISOString(),
      payload: {
        status: "running",
        userId: context.actor.userId,
      },
    });

    // Metadata-only log: never message text, keys, or profile names.
    console.info(
      `[chat] send tenant=${context.tenantId} thread=${target.conversationId} run=${runId}`,
    );

    const { messages: recent } = await loadRecentMessages(
      context.pool,
      ctx,
      target.conversationId,
      target.employeeId,
      MAX_HISTORY_MESSAGES,
    );
    const hermesMessages: HermesChatMessage[] = recent
      .filter((m) => m.role === "user" || m.role === "bot")
      .map((m) => ({
        role: m.role === "bot" ? ("assistant" as const) : ("user" as const),
        content: extractPlainText(m.blocks),
      }))
      .filter((m) => m.content.length > 0);

    // Serialize background Hermes turns per conversation so replies cannot interleave out of order.
    void serializeConversationSend(target.conversationId, async () => {
      let fullReply = "";
      const profile = binding?.profile ?? (target.hermesProfile || deps.hermesProfile.trim());
      const hermes = binding?.runtime ?? deps.hermes;
      const emitDelta = (delta: string) => {
        fullReply += delta;
        bus.emit(target.conversationId, {
          id: randomUUID(),
          spaceId: context.tenantId,
          threadId: target.conversationId,
          botId: target.employeeId,
          seq: bus.nextSeq(target.conversationId),
          type: "thread.progress",
          runId,
          createdAt: new Date().toISOString(),
          payload: { delta },
        });
      };

      const buildSessionMessage = (includeHistory: boolean): string => {
        if (!includeHistory) return text;
        const prior = hermesMessages.slice(0, -1);
        if (prior.length === 0) return text;
        const transcript = prior
          .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.content}`)
          .join("\n");
        return `[Prior conversation context]\n${transcript}\n\n[Current message]\n${text}`;
      };

      try {
        try {
          if (binding) {
            const current = await resolve();
            if (!current || current.profile !== profile) throw new Error("Employee disabled");
            await current.check();
          }
          let usedSessionStream = false;
          if (hermes.createSession && hermes.streamSessionChat) {
            let ensured = await ensureHermesSession(
              hermes,
              context.pool,
              ctx,
              target.conversationId,
              profile,
              target.hermesSessionId,
            );

            if (ensured.sessionId) {
              try {
                for await (const delta of hermes.streamSessionChat({
                  profile,
                  sessionId: ensured.sessionId,
                  message: buildSessionMessage(ensured.createdNow),
                  timeoutMs: CHAT_TIMEOUT_MS,
                })) {
                  emitDelta(delta);
                }
                usedSessionStream = true;
              } catch (err) {
                if (!(err instanceof HermesError && err.statusCode === 404) || fullReply.length > 0) {
                  throw err;
                }
                const supported = hermes.supportsSessions
                  ? await hermes.supportsSessions(profile).catch(() => false)
                  : true;
                if (!supported) {
                  console.warn(
                    `[chat] session-api-unsupported tenant=${context.tenantId} thread=${target.conversationId} run=${runId}`,
                  );
                } else {
                  // Bounded recovery: clear stale session id and recreate exactly once
                  console.warn(
                    `[chat] session-missing tenant=${context.tenantId} thread=${target.conversationId} run=${runId} action=recreate`,
                  );
                  await clearConversationHermesSessionId(
                    context.pool,
                    ctx,
                    target.conversationId,
                    ensured.sessionId,
                  );
                  ensured = await ensureHermesSession(
                    hermes,
                    context.pool,
                    ctx,
                    target.conversationId,
                    profile,
                    null,
                  );
                  if (!ensured.sessionId) {
                    throw new HermesError("Failed to recreate Hermes session.", 502);
                  }
                  for await (const delta of hermes.streamSessionChat({
                    profile,
                    sessionId: ensured.sessionId,
                    message: buildSessionMessage(true),
                    timeoutMs: CHAT_TIMEOUT_MS,
                  })) {
                    emitDelta(delta);
                  }
                  usedSessionStream = true;
                }
              }
            }
          }

          if (!usedSessionStream) {
            if (binding) throw new HermesError("Employee requires session support.");
            for await (const delta of hermes.streamChat({
              profile,
              messages: hermesMessages,
              timeoutMs: CHAT_TIMEOUT_MS,
            })) {
              emitDelta(delta);
            }
          }
        } catch (err) {
          if (err instanceof HermesQueuedError && err.runId && hermes.streamRunEvents) {
            for await (const delta of hermes.streamRunEvents({
              profile,
              runId: err.runId,
              timeoutMs: CHAT_TIMEOUT_MS,
            })) {
              emitDelta(delta);
            }
          } else {
            throw err;
          }
        }

        const finalText = fullReply || "(empty response)";
        const { message: botMsg } = await appendMessage(context.pool, ctx, {
          conversationId: target.conversationId,
          role: "bot",
          text: finalText,
          runId,
        });

        bus.emit(target.conversationId, {
          id: randomUUID(),
          spaceId: context.tenantId,
          threadId: target.conversationId,
          botId: target.employeeId,
          seq: bus.nextSeq(target.conversationId, botMsg.seq - 1),
          type: "thread.message.created",
          runId,
          createdAt: botMsg.created_at.toISOString(),
          payload: {
            messageId: botMsg.id,
            seq: botMsg.seq,
            role: "bot",
            blocks: botMsg.blocks,
          },
        });

        bus.emit(target.conversationId, {
          id: randomUUID(),
          spaceId: context.tenantId,
          threadId: target.conversationId,
          botId: target.employeeId,
          seq: bus.nextSeq(target.conversationId),
          type: "run.completed",
          runId,
          createdAt: new Date().toISOString(),
          payload: { status: "completed" },
        });
      } catch (err) {
        if (err instanceof HermesCancelledError) {
          console.info(
            `[chat] cancelled tenant=${context.tenantId} thread=${target.conversationId} run=${runId}`,
          );
          bus.emit(target.conversationId, {
            id: randomUUID(),
            spaceId: context.tenantId,
            threadId: target.conversationId,
            botId: target.employeeId,
            seq: bus.nextSeq(target.conversationId),
            type: "run.cancelled",
            runId,
            createdAt: new Date().toISOString(),
            payload: { status: "cancelled" },
          });
          return;
        }
        const message = binding ? "Employee runtime failed." : err instanceof Error ? err.message : "Hermes request failed.";
        console.warn(
          `[chat] failed tenant=${context.tenantId} thread=${target.conversationId} run=${runId}`,
        );
        bus.emit(target.conversationId, {
          id: randomUUID(),
          spaceId: context.tenantId,
          threadId: target.conversationId,
          botId: target.employeeId,
          seq: bus.nextSeq(target.conversationId),
          type: "run.failed",
          runId,
          createdAt: new Date().toISOString(),
          payload: { status: "failed", error: message },
        });
      }
    });

    return {
      taskId: runId,
      runId,
      seq: userMsg.seq,
    };
  });

  const subscribe = os.threads.subscribe.use(requireTenant).handler(async function* ({
    context,
    input,
  }) {
    const ctx = { userId: context.actor.userId, tenantId: context.tenantId };
    const target = await resolveTarget(context.pool, ctx, input.botId);

    const queue: ProductEvent[] = [];
    let notify: (() => void) | null = null;
    const push = (event: ProductEvent) => {
      queue.push(event);
      const wake = notify;
      notify = null;
      wake?.();
    };

    const unsubscribe = bus.subscribe(target.conversationId, push);
    const heartbeatTimer = setInterval(() => {
      push({
        id: randomUUID(),
        spaceId: context.tenantId,
        threadId: target.conversationId,
        botId: target.employeeId,
        seq: 0,
        type: "heartbeat",
        createdAt: new Date().toISOString(),
        payload: {},
      });
    }, 15_000);

    try {
      while (!context.signal?.aborted) {
        while (queue.length > 0) {
          yield queue.shift()!;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
          context.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
      }
    } finally {
      clearInterval(heartbeatTimer);
      unsubscribe();
    }
  });

  return { head, get, messages, send, subscribe };
}

