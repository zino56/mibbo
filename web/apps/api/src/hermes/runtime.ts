import { validateHermesBaseUrl } from "../env.js";

export interface HermesChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamChatOptions {
  profile: string;
  messages: HermesChatMessage[];
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface HermesRuntime {
  health(signal?: AbortSignal): Promise<{ ok: boolean }>;
  streamChat(options: StreamChatOptions): AsyncGenerator<string, void, void>;
}

export class HermesError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
  ) {
    super(message);
    this.name = "HermesError";
  }
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_STREAM_TIMEOUT_MS = 120_000;

export function buildCompletionsUrl(baseUrl: string, profile: string): string {
  const origin = validateHermesBaseUrl(baseUrl);
  const trimmedProfile = profile.trim();
  if (!trimmedProfile) {
    return `${origin}/v1/chat/completions`;
  }
  return `${origin}/p/${encodeURIComponent(trimmedProfile)}/v1/chat/completions`;
}

export class HttpHermesRuntime implements HermesRuntime {
  private readonly baseUrl: string;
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
    this.defaultProfile = (options.defaultProfile ?? "").trim();
  }

  async health(signal?: AbortSignal): Promise<{ ok: boolean }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        method: "GET",
        signal: controller.signal,
      });
      return { ok: res.ok };
    } catch {
      return { ok: false };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async *streamChat(options: StreamChatOptions): AsyncGenerator<string, void, void> {
    const effectiveProfile = options.profile.trim() || this.defaultProfile;
    if (!this.isExactDevelopment && !effectiveProfile) {
      throw new HermesError("Hermes profile is required outside development mode.");
    }
    if (!this.apiKey) {
      throw new HermesError("Hermes is not configured on the server.");
    }

    const url = buildCompletionsUrl(this.baseUrl, effectiveProfile);
    const timeoutMs = options.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;

    const connectController = new AbortController();
    const streamController = new AbortController();
    const connectTimer = setTimeout(() => connectController.abort(), DEFAULT_CONNECT_TIMEOUT_MS);
    const streamTimer = setTimeout(() => streamController.abort(), timeoutMs);

    const onCallerAbort = () => {
      connectController.abort();
      streamController.abort();
    };
    options.signal?.addEventListener("abort", onCallerAbort, { once: true });

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          messages: options.messages,
          stream: true,
        }),
        signal: AbortSignal.any([connectController.signal, streamController.signal]),
      });
    } catch {
      clearTimeout(connectTimer);
      clearTimeout(streamTimer);
      options.signal?.removeEventListener("abort", onCallerAbort);
      console.warn("[hermes] Could not reach Hermes");
      throw new HermesError("Could not reach Hermes.", 502);
    }
    clearTimeout(connectTimer);

    if (!response.ok || !response.body) {
      // Log status only — never the key, never upstream body, never profile name.
      const status = response.status;
      await response.body?.cancel().catch(() => undefined);
      clearTimeout(streamTimer);
      options.signal?.removeEventListener("abort", onCallerAbort);
      console.warn(`[hermes] Rejected chat request (HTTP ${status})`);
      throw new HermesError("Hermes rejected the request.", 502);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newlineIdx).trimEnd();
          buffer = buffer.slice(newlineIdx + 1);

          if (!line || !line.startsWith("data:")) continue;
          const data = line.slice("data:".length).trim();
          if (data === "[DONE]") return;

          let parsed: unknown;
          try {
            parsed = JSON.parse(data);
          } catch {
            continue;
          }
          const content = (
            parsed as { choices?: Array<{ delta?: { content?: unknown } }> }
          )?.choices?.[0]?.delta?.content;
          if (typeof content === "string" && content.length > 0) {
            yield content;
          }
        }
      }
    } finally {
      clearTimeout(streamTimer);
      options.signal?.removeEventListener("abort", onCallerAbort);
      await reader.cancel().catch(() => undefined);
    }
  }
}

