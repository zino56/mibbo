import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { manifest } from "../hermes/business.js";

export async function businessGateway(tenantId: string) {
  const key = randomUUID();
  const calls: string[] = [];
  const state = { unsafe: false, sessions: true, creates: 0, defaultAccepts: false };
  const server = createServer(async (req, res) => {
    const url = req.url!;
    const json = (body: unknown) => res.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(body));
    if (url === "/health") return json({ platform: "hermes-agent", status: "ok", version: "0.23.5" });
    if (url === "/v1/toolsets" && state.defaultAccepts) return json({});
    if (!url.startsWith("/p/support/") || req.headers.authorization !== "Bearer " + key)
      return res.writeHead(401).end();
    if (url.endsWith("/v1/capabilities")) return json({
      platform: "hermes-agent", auth: { required: true, type: "bearer" }, endpoints: {
        session_create: { method: "POST", path: "/api/sessions" },
        session_chat_stream: { method: "POST", path: "/api/sessions/{session_id}/chat/stream" },
      },
    });
    if (url.endsWith("/v1/toolsets")) return json({ platform: "api_server", data: [
      { name: "memory", enabled: true, tools: ["memory"] },
      { name: "terminal", enabled: state.unsafe, tools: ["terminal"] },
    ] });
    if (url.endsWith("/api/sessions?limit=1")) {
      if (!state.sessions) return res.writeHead(404).end();
      return json({ sessions: [] });
    }
    if (url.endsWith("/api/sessions") && state.sessions) {
      state.creates++;
      return json({ id: "session-" + tenantId });
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push(url + " " + body);
    if (!url.endsWith("/chat/stream")) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end('event: assistant.delta\ndata: {"delta":"Answer"}\n\nevent: assistant.completed\ndata: {"status":"completed"}\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture bind");
  const m = manifest.parse({ tenantId, homeId: randomUUID(), port: address.port, mode: "attach",
    isolationReviewed: true, version: "0.23.5", employees: [{ name: "Support", profile: "support", key }] });
  return { m, calls, state, close() { server.close(); server.closeAllConnections(); } };
}
