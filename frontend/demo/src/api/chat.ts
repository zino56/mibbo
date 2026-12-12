// Streaming chat client — talks only to our FastAPI backend at the
// same-origin `/api/chat` endpoint. The Hermes API key lives exclusively
// on the backend and is never referenced, fetched, or rendered here.

import type { ChatMessage } from "./stub";

const CHAT_ENDPOINT = "/api/chat";

export interface StreamChatHandlers {
  /** Called for each incremental text delta from the assistant. */
  onDelta: (text: string) => void;
  /** Called with a human-readable message if the request fails. */
  onError: (message: string) => void;
}

function toRole(message: ChatMessage): "user" | "assistant" {
  return message.sender === "user" ? "user" : "assistant";
}

/**
 * Sends the conversation history to the backend and streams the assistant's
 * reply back through `handlers` as it arrives (SSE over fetch).
 */
export async function streamChatMessage(
  history: ChatMessage[],
  handlers: StreamChatHandlers,
): Promise<void> {
  const response = await fetch(CHAT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: history.map((message) => ({
        role: toRole(message),
        content: message.body,
      })),
    }),
  });

  if (!response.ok || !response.body) {
    handlers.onError(`The server responded with status ${response.status}.`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleEvent = (data: string) => {
    if (data === "[DONE]") return;
    try {
      const event: unknown = JSON.parse(data);
      if (
        typeof event === "object" &&
        event !== null &&
        "delta" in event &&
        typeof (event as { delta: unknown }).delta === "string"
      ) {
        handlers.onDelta((event as { delta: string }).delta);
      } else if (
        typeof event === "object" &&
        event !== null &&
        "error" in event &&
        typeof (event as { error: unknown }).error === "string"
      ) {
        handlers.onError((event as { error: string }).error);
      }
    } catch {
      // Ignore frames that are not valid JSON events.
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // SSE frames are separated by a blank line.
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of frame.split("\n")) {
        if (line.startsWith("data:")) handleEvent(line.slice("data:".length).trim());
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}
