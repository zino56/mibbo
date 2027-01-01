import { validateHermesBaseUrl } from "../env.js";
import {
  HermesCancelledError,
  HermesError,
  HermesQueuedError,
  type HermesChatMessage,
  type StreamChatOptions,
} from "./runtime.js";

export interface HermesHealth {
  ok: boolean;
  status?: string;
  version?: string;
  platform?: string;
}

export interface HermesDetailedHealth {
  ok: boolean;
  platforms?: Record<string, unknown>;
  host?: string;
  port?: number;
  storedRuns?: number;
}

export interface HermesCapabilities {
  runtimeMode?: string;
  toolExecution?: string;
  splitRuntime?: boolean;
  chatCompletions?: boolean;
  responsesApi?: boolean;
  skillsApi?: boolean;
  jobsAdmin?: boolean;
  adminConfigRw?: boolean;
  memoryWriteApi?: boolean;
  audioApi?: boolean;
  cors?: boolean;
}

export interface HermesSessionSummary {
  id: string;
  title?: string;
  model?: string;
  createdAt?: string;
  updatedAt?: string;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_STREAM_TIMEOUT_MS = 120_000;
const PROFILE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SESSION_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;

function extractEnvelopeList(raw: unknown, ...keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
  }
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  for (const key of ["data", ...keys]) {
    const val = obj[key];
    if (Array.isArray(val)) {
      return val.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
    }
  }
  return [];
}

export function validateProfileSlug(profile: string): string {
  const trimmed = profile.trim();
  if (!trimmed) return "";
  if (!PROFILE_SLUG_RE.test(trimmed)) {
    throw new HermesError("Invalid Hermes profile name.", 400);
  }
  return trimmed;
}

export function validateSessionId(sessionId: string): string {
  const trimmed = sessionId.trim();
  if (!trimmed || !SESSION_ID_RE.test(trimmed)) {
    throw new HermesError("Invalid Hermes session id.", 400);
  }
  return trimmed;
}

export class HermesGatewayClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly isExactDevelopment: boolean;
  private readonly defaultProfile: string;

  constructor(options: {
    baseUrl: string;
    apiKey: string;
    isExactDevelopment: boolean;
    defaultProfile?: string;
  }) {
    this.baseUrl = validateHermesBaseUrl(options.baseUrl);
    this.apiKey = options.apiKey;
    this.isExactDevelopment = options.isExactDevelopment;
    this.defaultProfile = validateProfileSlug(options.defaultProfile ?? "");
  }

  private resolveProfilePrefix(profile?: string): string {
    const effective = validateProfileSlug(profile ?? "") || this.defaultProfile;
    if (!this.isExactDevelopment && !effective) {
      throw new HermesError("Hermes profile is required outside development mode.");
    }
    return effective ? `/p/${encodeURIComponent(effective)}` : "";
  }

  private async requestJson<T>(
    path: string,
    options: {
      method?: "GET" | "POST" | "PATCH" | "DELETE";
      body?: unknown;
      auth?: boolean;
      profile?: string;
      useProfilePrefix?: boolean;
      signal?: AbortSignal;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const auth = options.auth ?? true;
    if (auth && !this.apiKey) {
      throw new HermesError("Hermes is not configured on the server.");
    }

    const prefix = options.useProfilePrefix ? this.resolveProfilePrefix(options.profile) : "";
    const url = `${this.baseUrl}${prefix}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    let res: Response;
    try {
      const headers: Record<string, string> = {};
      if (auth) headers.Authorization = `Bearer ${this.apiKey}`;
      if (options.body !== undefined) headers["Content-Type"] = "application/json";

      res = await fetch(url, {
        redirect: "error",
        method: options.method ?? "GET",
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch {
      console.warn(`[hermes] Gateway request failed path=${path}`);
      throw new HermesError("Could not reach Hermes.", 502);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }

    if (!res.ok) {
      const status = res.status;
      await res.body?.cancel().catch(() => undefined);
      console.warn(`[hermes] Gateway rejected ${path} (HTTP ${status})`);
      throw new HermesError(`Hermes rejected the request (HTTP ${status}).`, status === 404 ? 404 : 502);
    }

    return (await res.json()) as T;
  }

  async health(signal?: AbortSignal): Promise<HermesHealth> {
    try {
      const data = await this.requestJson<{
        status?: string;
        version?: string;
        platform?: string;
      }>("/health", { auth: false, signal, timeoutMs: 5_000 });
      return {
        ok: true,
        status: data.status,
        version: data.version,
        platform: data.platform,
      };
    } catch {
      return { ok: false };
    }
  }

  async healthDetailed(signal?: AbortSignal): Promise<HermesDetailedHealth> {
    try {
      const data = await this.requestJson<Record<string, unknown>>("/health/detailed", { signal });
      return {
        ok: true,
        platforms:
          data.platforms && typeof data.platforms === "object"
            ? (data.platforms as Record<string, unknown>)
            : undefined,
        storedRuns: typeof data.stored_runs === "number" ? data.stored_runs : undefined,
      };
    } catch {
      return { ok: false };
    }
  }

  async capabilities(profile?: string, signal?: AbortSignal): Promise<HermesCapabilities> {
    const raw = await this.requestJson<Record<string, unknown>>("/v1/capabilities", {
      profile,
      useProfilePrefix: Boolean(profile?.trim()),
      signal,
    });
    const runtime =
      raw.runtime && typeof raw.runtime === "object" ? (raw.runtime as Record<string, unknown>) : {};
    const features =
      raw.features && typeof raw.features === "object"
        ? (raw.features as Record<string, unknown>)
        : raw;

    return {
      runtimeMode: typeof runtime.mode === "string" ? runtime.mode : typeof raw.runtime_mode === "string" ? raw.runtime_mode : undefined,
      toolExecution: typeof runtime.tool_execution === "string" ? runtime.tool_execution : typeof raw.tool_execution === "string" ? raw.tool_execution : undefined,
      splitRuntime: typeof runtime.split_runtime === "boolean" ? runtime.split_runtime : typeof raw.split_runtime === "boolean" ? raw.split_runtime : undefined,
      chatCompletions: Boolean(features.chat_completions ?? raw.chat_completions),
      responsesApi: Boolean(features.responses_api ?? raw.responses_api),
      skillsApi: Boolean(features.skills_api ?? raw.skills_api),
      jobsAdmin: Boolean(features.jobs_admin ?? raw.jobs_admin),
      adminConfigRw: Boolean(features.admin_config_rw ?? raw.admin_config_rw),
      memoryWriteApi: Boolean(features.memory_write_api ?? raw.memory_write_api),
      audioApi: Boolean(features.audio_api ?? raw.audio_api),
      cors: Boolean(features.cors ?? raw.cors),
    };
  }

  async listModels(signal?: AbortSignal): Promise<Array<{ id: string }>> {
    const raw = await this.requestJson<{ data?: Array<{ id?: string }>; models?: Array<{ id?: string }> }>(
      "/v1/models",
      { signal },
    );
    const items = raw.data ?? raw.models ?? [];
    return items
      .filter((m): m is { id: string } => typeof m?.id === "string")
      .map((m) => ({ id: m.id }));
  }

  async listSkills(profile?: string, signal?: AbortSignal): Promise<Array<{ name: string; description?: string; enabled?: boolean }>> {
    const raw = await this.requestJson<unknown>(
      "/v1/skills",
      { profile, useProfilePrefix: Boolean(profile?.trim()), signal },
    );
    const list = extractEnvelopeList(raw, "skills");
    return list
      .filter((s) => typeof s.name === "string")
      .map((s) => ({
        name: String(s.name),
        description: typeof s.description === "string" ? s.description : undefined,
        enabled: typeof s.enabled === "boolean" ? s.enabled : undefined,
      }));
  }

  async listToolsets(profile?: string, signal?: AbortSignal): Promise<Array<{ name: string; enabled?: boolean }>> {
    const raw = await this.requestJson<unknown>(
      "/v1/toolsets",
      { profile, useProfilePrefix: Boolean(profile?.trim()), signal },
    );
    const list = extractEnvelopeList(raw, "toolsets");
    return list
      .filter((t) => typeof t.name === "string" || typeof t.id === "string")
      .map((t) => ({
        name: String(t.name ?? t.id),
        enabled: typeof t.enabled === "boolean" ? t.enabled : undefined,
      }));
  }

  async listSessions(profile?: string, signal?: AbortSignal): Promise<HermesSessionSummary[]> {
    const raw = await this.requestJson<unknown>(
      "/api/sessions",
      { profile, useProfilePrefix: Boolean(profile?.trim()), signal },
    );
    const list = extractEnvelopeList(raw, "sessions");
    return list
      .filter((s) => typeof s.id === "string" || typeof s.session_id === "string")
      .map((s) => ({
        id: String(s.id ?? s.session_id),
        title: typeof s.title === "string" ? s.title : undefined,
        model: typeof s.model === "string" ? s.model : undefined,
        createdAt: typeof s.created_at === "string" ? s.created_at : undefined,
        updatedAt: typeof s.updated_at === "string" ? s.updated_at : undefined,
      }));
  }

  async listJobs(profile?: string, signal?: AbortSignal): Promise<Array<{ id: string; name?: string; enabled?: boolean }>> {
    const raw = await this.requestJson<unknown>(
      "/api/jobs",
      { profile, useProfilePrefix: Boolean(profile?.trim()), signal },
    );
    const list = extractEnvelopeList(raw, "jobs");
    return list
      .filter((j) => typeof j.id === "string")
      .map((j) => ({
        id: String(j.id),
        name: typeof j.name === "string" ? j.name : undefined,
        enabled: typeof j.enabled === "boolean" ? j.enabled : undefined,
      }));
  }

  async supportsSessions(profile?: string, signal?: AbortSignal): Promise<boolean> {
    try {
      await this.requestJson<unknown>("/api/sessions", {
        profile,
        useProfilePrefix: Boolean(profile?.trim()),
        signal,
        timeoutMs: 5_000,
      });
      return true;
    } catch (err) {
      if (err instanceof HermesError && err.statusCode === 404) {
        return false;
      }
      throw err;
    }
  }

  async deleteSession(options: {
    profile?: string;
    sessionId: string;
    signal?: AbortSignal;
  }): Promise<void> {
    const sessionId = validateSessionId(options.sessionId);
    await this.requestJson<unknown>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      profile: options.profile,
      useProfilePrefix: true,
      signal: options.signal,
      timeoutMs: 5_000,
    });
  }

  async createSession(
    options: { profile?: string; title?: string; signal?: AbortSignal } = {},
  ): Promise<{ id: string }> {
    const raw = await this.requestJson<{ id?: string; session_id?: string; session?: { id?: string } }>(
      "/api/sessions",
      {
        method: "POST",
        body: options.title ? { title: options.title } : {},
        profile: options.profile,
        useProfilePrefix: true,
        signal: options.signal,
      },
    );
    const id = raw.id ?? raw.session_id ?? raw.session?.id;
    if (!id || typeof id !== "string") {
      throw new HermesError("Hermes did not return a session id.", 502);
    }
    return { id: validateSessionId(id) };
  }

  async *streamSessionChat(options: {
    profile: string;
    sessionId: string;
    message: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): AsyncGenerator<string, void, void> {
    const sessionId = validateSessionId(options.sessionId);
    const prefix = this.resolveProfilePrefix(options.profile);
    const url = `${this.baseUrl}${prefix}/api/sessions/${encodeURIComponent(sessionId)}/chat/stream`;
    yield* this.streamSse(url, { message: options.message }, options.signal, options.timeoutMs);
  }

  async *streamRunEvents(options: {
    profile?: string;
    runId: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): AsyncGenerator<string, void, void> {
    const runId = validateSessionId(options.runId);
    const prefix = options.profile?.trim() ? this.resolveProfilePrefix(options.profile) : "";
    const url = `${this.baseUrl}${prefix}/v1/runs/${encodeURIComponent(runId)}/events`;
    yield* this.streamSse(url, undefined, options.signal, options.timeoutMs, "GET");
  }

  async *streamChat(options: StreamChatOptions): AsyncGenerator<string, void, void> {
    const prefix = this.resolveProfilePrefix(options.profile);
    const url = `${this.baseUrl}${prefix}/v1/chat/completions`;
    yield* this.streamSse(
      url,
      { messages: options.messages, stream: true },
      options.signal,
      options.timeoutMs,
    );
  }

  private async *streamSse(
    url: string,
    payload: Record<string, unknown> | undefined,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_STREAM_TIMEOUT_MS,
    method: "POST" | "GET" = "POST",
  ): AsyncGenerator<string, void, void> {
    if (!this.apiKey) {
      throw new HermesError("Hermes is not configured on the server.");
    }

    const connectController = new AbortController();
    const streamController = new AbortController();
    const connectTimer = setTimeout(() => connectController.abort(), DEFAULT_CONNECT_TIMEOUT_MS);
    const streamTimer = setTimeout(() => streamController.abort(), timeoutMs);

    const onCallerAbort = () => {
      connectController.abort();
      streamController.abort();
    };
    signal?.addEventListener("abort", onCallerAbort, { once: true });

    let response: Response;
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
      };
      if (payload !== undefined) headers["Content-Type"] = "application/json";
      response = await fetch(url, {
        redirect: "error",
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
        signal: AbortSignal.any([connectController.signal, streamController.signal]),
      });
    } catch {
      clearTimeout(connectTimer);
      clearTimeout(streamTimer);
      signal?.removeEventListener("abort", onCallerAbort);
      console.warn("[hermes] Could not reach Hermes");
      throw new HermesError("Could not reach Hermes.", 502);
    }
    clearTimeout(connectTimer);

    if (!response.ok || !response.body) {
      const status = response.status;
      await response.body?.cancel().catch(() => undefined);
      clearTimeout(streamTimer);
      signal?.removeEventListener("abort", onCallerAbort);
      console.warn(`[hermes] Rejected chat request (HTTP ${status})`);
      throw new HermesError("Hermes rejected the request.", status === 404 ? 404 : 502);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "";
    let emittedAnyDelta = false;
    let queuedMeta: { runId?: string; deliveryId?: string } | null = null;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newlineIdx).trimEnd();
          buffer = buffer.slice(newlineIdx + 1);

          if (!line) {
            currentEvent = "";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice("event:".length).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          const data = line.slice("data:".length).trim();
          if (data === "[DONE]") {
            if (queuedMeta && !emittedAnyDelta) {
              throw new HermesQueuedError(
                "Hermes run is queued.",
                queuedMeta.runId,
                queuedMeta.deliveryId,
              );
            }
            return;
          }

          if (currentEvent === "error" || currentEvent === "run.failed") {
            throw new HermesError("Hermes stream error.", 502);
          }
          if (currentEvent === "run.cancelled") {
            throw new HermesCancelledError();
          }
          if (NON_ANSWER_EVENTS.has(currentEvent)) {
            continue;
          }

          let parsed: unknown;
          try {
            parsed = JSON.parse(data);
          } catch {
            continue;
          }
          if (isSseErrorFrame(parsed)) {
            throw new HermesError("Hermes stream error.", 502);
          }
          if (isCancelledFrame(parsed)) {
            throw new HermesCancelledError();
          }
          if (currentEvent === "run.queued" || isQueuedFrame(parsed)) {
            const obj = parsed as Record<string, unknown>;
            queuedMeta = {
              runId: typeof obj.run_id === "string" ? obj.run_id : undefined,
              deliveryId: typeof obj.delivery_id === "string" ? obj.delivery_id : undefined,
            };
            continue;
          }
          if (currentEvent === "assistant.completed" || isCompletedFrame(parsed)) {
            if (!emittedAnyDelta) {
              const finalContent = extractCompletedText(parsed);
              if (finalContent) {
                emittedAnyDelta = true;
                yield finalContent;
              }
            }
            continue;
          }
          const delta = extractSseDelta(parsed, currentEvent);
          if (delta) {
            emittedAnyDelta = true;
            yield delta;
          }
        }
      }
      if (queuedMeta && !emittedAnyDelta) {
        throw new HermesQueuedError(
          "Hermes run is queued.",
          queuedMeta.runId,
          queuedMeta.deliveryId,
        );
      }
    } catch (err) {
      if (err instanceof HermesError) throw err;
      throw new HermesError("Hermes stream interrupted.", 502);
    } finally {
      clearTimeout(streamTimer);
      signal?.removeEventListener("abort", onCallerAbort);
      await reader.cancel().catch(() => undefined);
    }
  }
}

function isCancelledFrame(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  return (parsed as Record<string, unknown>).type === "run.cancelled";
}

function isQueuedFrame(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  return (parsed as Record<string, unknown>).type === "run.queued";
}

export function isSseErrorFrame(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  const obj = parsed as Record<string, unknown>;
  return Boolean(obj.error) || obj.type === "error" || obj.type === "run.failed";
}

function isCompletedFrame(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  const obj = parsed as Record<string, unknown>;
  return obj.type === "assistant.completed";
}

function extractCompletedText(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.content === "string" && obj.content.length > 0) return obj.content;
  if (typeof obj.text === "string" && obj.text.length > 0) return obj.text;
  return null;
}

const NON_ANSWER_EVENTS = new Set([
  "tool.progress",
  "tool.started",
  "tool.completed",
  "tool.failed",
  "assistant.commentary",
  "message.started",
  "run.started",
  "run.completed",
  "hermes.tool.progress",
]);

export function extractSseDelta(parsed: unknown, eventName = ""): string | null {
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;

  if (
    NON_ANSWER_EVENTS.has(eventName) ||
    (typeof obj.type === "string" && NON_ANSWER_EVENTS.has(obj.type))
  ) {
    return null;
  }

  // OpenAI /v1/chat/completions delta
  const choiceContent = (
    obj.choices as Array<{ delta?: { content?: unknown } }> | undefined
  )?.[0]?.delta?.content;
  if (typeof choiceContent === "string" && choiceContent.length > 0) {
    return choiceContent;
  }

  // Native Hermes v0.23.6 /api/sessions/{id}/chat/stream events
  if (eventName === "assistant.delta" || obj.type === "assistant.delta") {
    if (typeof obj.delta === "string" && obj.delta.length > 0) return obj.delta;
    if (typeof obj.text === "string" && obj.text.length > 0) return obj.text;
    if (typeof obj.content === "string" && obj.content.length > 0) return obj.content;
    return null;
  }

  if (typeof obj.delta === "string" && obj.delta.length > 0) {
    return obj.delta;
  }
  if (
    (obj.type === "delta" || obj.type === "content" || obj.type === "text_delta") &&
    typeof obj.content === "string" &&
    obj.content.length > 0
  ) {
    return obj.content;
  }
  return null;
}

export type { HermesChatMessage };

