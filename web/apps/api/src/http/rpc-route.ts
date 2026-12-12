import { onError, ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type { Hono } from "hono";
import type { Pool } from "pg";
import type { createRequestSessionResolver } from "../auth/request-session.js";
import type { AppEnv } from "../env.js";
import { handleRpcError } from "./rpc-errors.js";

/**
 * Adapted from research/rakazo/apps/api/src/http/rpc-route.ts.
 * Mounts oRPC at /rpc/* with CSRF origin verification for cookie requests.
 */
export function mountRpcRoute(
  app: Hono,
  router: unknown,
  resolveSession: ReturnType<typeof createRequestSessionResolver>,
  pool: Pool,
  env: Pick<AppEnv, "webOrigin" | "betterAuthUrl">,
) {
  const rpc = new RPCHandler(router as never, {
    clientInterceptors: [onError((error) => handleRpcError(error))],
  });

  const trustedOrigins = new Set([env.webOrigin, env.betterAuthUrl]);

  app.use("/rpc/*", async (c, next) => {
    if (crossSiteCookieRequest(c.req.raw, trustedOrigins)) {
      return c.json({ error: "Request origin is not allowed." }, 403);
    }

    const session = await resolveSession(c.req.raw);

    const { matched, response } = await rpc.handle(c.req.raw, {
      prefix: "/rpc",
      context: {
        actor: session?.actor ?? null,
        sessionId: session?.sessionId,
        pool,
        signal: c.req.raw.signal,
      },
    });

    if (!matched) return next();

    const reply = c.newResponse(response.body, response);
    if (session?.setCookies) {
      for (const cookie of session.setCookies) {
        reply.headers.append("set-cookie", cookie);
      }
    }
    return reply;
  });
}

export function crossSiteCookieRequest(
  request: Request,
  trustedOrigins: Set<string>,
): boolean {
  if (!request.headers.has("cookie")) return false;
  if (request.headers.get("authorization")?.startsWith("Bearer ")) return false;
  const origin = request.headers.get("origin");
  return origin !== null && !trustedOrigins.has(origin);
}

export function unusedRpcError(): never {
  throw new ORPCError("NOT_IMPLEMENTED");
}

