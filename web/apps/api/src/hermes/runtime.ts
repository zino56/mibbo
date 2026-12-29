import { validateHermesBaseUrl } from "../env.js";
import { HermesGatewayClient } from "./gateway-client.js";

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
  supportsSessions?(profile?: string, signal?: AbortSignal): Promise<boolean>;
  createSession?(options: { profile?: string; title?: string; signal?: AbortSignal }): Promise<{ id: string }>;
  deleteSession?(options: { profile?: string; sessionId: string; signal?: AbortSignal }): Promise<void>;
  streamSessionChat?(options: {
    profile: string;
    sessionId: string;
    message: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): AsyncGenerator<string, void, void>;
  streamRunEvents?(options: {
    profile?: string;
    runId: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): AsyncGenerator<string, void, void>;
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

export class HermesQueuedError extends HermesError {
  constructor(
    message: string,
    readonly runId?: string,
    readonly deliveryId?: string,
  ) {
    super(message, 202);
    this.name = "HermesQueuedError";
  }
}

export class HermesCancelledError extends HermesError {
  constructor(message = "Hermes run was cancelled.") {
    super(message, 499);
    this.name = "HermesCancelledError";
  }
}

export function buildCompletionsUrl(baseUrl: string, profile: string): string {
  const origin = validateHermesBaseUrl(baseUrl);
  const trimmedProfile = profile.trim();
  if (!trimmedProfile) {
    return `${origin}/v1/chat/completions`;
  }
  return `${origin}/p/${encodeURIComponent(trimmedProfile)}/v1/chat/completions`;
}

export class HttpHermesRuntime implements HermesRuntime {
  private readonly gateway: HermesGatewayClient;

  constructor(options: {
    baseUrl: string;
    apiKey: string;
    isExactDevelopment: boolean;
    defaultProfile?: string;
  }) {
    this.gateway = new HermesGatewayClient(options);
  }

  async health(signal?: AbortSignal): Promise<{ ok: boolean }> {
    const res = await this.gateway.health(signal);
    return { ok: res.ok };
  }

  supportsSessions(profile?: string, signal?: AbortSignal): Promise<boolean> {
    return this.gateway.supportsSessions(profile, signal);
  }

  createSession(options: { profile?: string; title?: string; signal?: AbortSignal }): Promise<{ id: string }> {
    return this.gateway.createSession(options);
  }

  deleteSession(options: { profile?: string; sessionId: string; signal?: AbortSignal }): Promise<void> {
    return this.gateway.deleteSession(options);
  }

  streamSessionChat(options: {
    profile: string;
    sessionId: string;
    message: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): AsyncGenerator<string, void, void> {
    return this.gateway.streamSessionChat(options);
  }

  streamChat(options: StreamChatOptions): AsyncGenerator<string, void, void> {
    return this.gateway.streamChat(options);
  }

  streamRunEvents(options: {
    profile?: string;
    runId: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): AsyncGenerator<string, void, void> {
    return this.gateway.streamRunEvents(options);
  }
}

