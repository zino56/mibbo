import { Hono } from "hono";
import type { createRequestSessionResolver } from "../auth/request-session.js";
import type { HermesControlAdapter } from "../hermes/control-adapter.js";

export function hermesAdminRoutes(
  resolveSession: ReturnType<typeof createRequestSessionResolver>,
  controlAdapter: HermesControlAdapter,
) {
  const app = new Hono();

  app.get("/api/admin/hermes/overview", async (c) => {
    const session = await resolveSession(c.req.raw);
    if (!session) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const { userId, tenantId, tenantRole } = session.actor;
    if (!tenantId || (tenantRole !== "owner" && tenantRole !== "admin")) {
      return c.json({ error: "Forbidden" }, 403);
    }

    const overview = await controlAdapter.getOverview(
      { userId, tenantRole },
      c.req.raw.signal,
    );
    return c.json(overview);
  });

  return app;
}

