import type { AuthCapabilities } from "@mibbo/contracts";
import { signupsOpen } from "@mibbo/core";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Pool } from "pg";
import { createMibboAuth, type MibboAuth } from "./auth/index.js";
import { createRequestSessionResolver } from "./auth/request-session.js";
import { createTenant, listTenantMembers, listUserTenants, renameTenant } from "./db/tenants.js";
import { createEmailSender, type EmailSender } from "./email.js";
import type { AppEnv } from "./env.js";
import { clientIpMiddleware } from "./http/client-ip.js";
import { healthRoutes } from "./http/health.js";
import { handleHttpError } from "./http/rpc-errors.js";
import { mountRpcRoute } from "./http/rpc-route.js";
import { createMibboRouter } from "./router.js";
import { HermesControlAdapter } from "./hermes/control-adapter.js";
import { HermesGatewayClient } from "./hermes/gateway-client.js";
import { hermesAdminRoutes } from "./routes/hermes-admin.js";

export interface CreateAppOptions {
  env: AppEnv;
  pool: Pool;
  sendEmail?: EmailSender;
  checkBreachedPasswords?: boolean;
  controlAdapter?: HermesControlAdapter;
}

export function createApp({
  env,
  pool,
  sendEmail = createEmailSender(env),
  checkBreachedPasswords,
  controlAdapter,
}: CreateAppOptions): { app: Hono; auth: MibboAuth } {
  const app = new Hono();
  const auth = createMibboAuth({
    pool,
    env,
    sendEmail,
    checkBreachedPasswords,
  });
  const resolveSession = createRequestSessionResolver(auth, pool);

  app.onError(handleHttpError);
  app.use("*", clientIpMiddleware(env.trustedProxies));
  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (!origin) return env.webOrigin;
        return origin === env.webOrigin || origin === env.betterAuthUrl ? origin : null;
      },
      credentials: true,
      allowHeaders: ["Content-Type", "Authorization", "x-mibbo-tenant-id"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  app.use("/api/auth/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.use("/rpc/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.route("/", healthRoutes(pool));

  // Capabilities endpoint read by @mibbo/web auth UI (matches authCapabilitiesSchema)
  app.get("/api/auth/capabilities", (c) => {
    const registrationOpen = signupsOpen(env.signupsEnabled);
    const capabilities: AuthCapabilities = {
      sso: null,
      providers: [],
      passwordAuth: true,
      passwordReset: true,
      resetUrl: `${env.webOrigin}/reset-password`,
      emailCode: false,
      registrationOpen,
      billing: false,
      passkeyRpId: null,
    };
    return c.json(capabilities);
  });

  // Better Auth HTTP routes (/api/auth/*)
  app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

  // Explicit REST tenant endpoints (also exposed via oRPC for @mibbo/web)
  app.get("/api/tenants", async (c) => {
    const session = await resolveSession(c.req.raw);
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    const tenants = await listUserTenants(pool, session.actor.userId);
    return c.json({
      tenants,
      activeTenantId: session.actor.tenantId,
    });
  });

  app.post("/api/tenants", async (c) => {
    const session = await resolveSession(c.req.raw);
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { name?: unknown };
    const name = typeof body.name === "string" ? body.name : "";
    const created = await createTenant(pool, session.actor.userId, name);
    return c.json(created, 201);
  });

  app.get("/api/tenants/:tenantId/members", async (c) => {
    const requestedId = c.req.param("tenantId");
    const headers = new Headers(c.req.raw.headers);
    headers.set("x-mibbo-tenant-id", requestedId);
    const req = new Request(c.req.raw, { headers });
    const session = await resolveSession(req);
    if (!session || !session.actor.tenantId) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const members = await listTenantMembers(pool, {
      userId: session.actor.userId,
      tenantId: session.actor.tenantId,
    });
    return c.json({ members });
  });

  app.patch("/api/tenants/:tenantId", async (c) => {
    const requestedId = c.req.param("tenantId");
    const headers = new Headers(c.req.raw.headers);
    headers.set("x-mibbo-tenant-id", requestedId);
    const req = new Request(c.req.raw, { headers });
    const session = await resolveSession(req);
    if (!session || !session.actor.tenantId || !session.actor.tenantRole) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const body = (await c.req.json().catch(() => ({}))) as { name?: unknown };
    const name = typeof body.name === "string" ? body.name : "";
    const updated = await renameTenant(
      pool,
      { userId: session.actor.userId, tenantId: session.actor.tenantId },
      session.actor.tenantRole,
      name,
    );
    return c.json(updated);
  });

  const adapter =
    controlAdapter ??
    new HermesControlAdapter({
      gateway: new HermesGatewayClient({
        baseUrl: env.hermesBaseUrl,
        apiKey: env.hermesApiKey,
        isExactDevelopment: env.isExactDevelopment,
        defaultProfile: env.hermesProfile,
      }),
    });

  app.route("/", hermesAdminRoutes(resolveSession, adapter, env));

  const router = createMibboRouter({ env });
  mountRpcRoute(app, router, resolveSession, pool, env);

  return { app, auth };
}

