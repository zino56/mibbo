import { ClientError } from "@mibbo/core";
import { ORPCError } from "@orpc/server";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { clientErrorStatus } from "./client-error-status.js";

/**
 * Adapted from research/rakazo/apps/api/src/rpc-errors.ts.
 */
export function handleHttpError(error: unknown, c: Context) {
  if (error instanceof HTTPException) {
    return error.getResponse();
  }
  if (error instanceof ClientError) {
    return c.json({ error: error.message, code: error.code }, clientErrorStatus(error.kind));
  }
  console.error("[mibbo-api] Unhandled HTTP error:", error instanceof Error ? error.message : error);
  return c.json({ error: "Internal server error" }, 500);
}

export function handleRpcError(error: unknown) {
  if (error instanceof ORPCError) return;
  if (error instanceof ClientError) {
    throw new ORPCError(error.kind, {
      status: clientErrorStatus(error.kind),
      message: error.message,
      data: { code: error.code },
    });
  }
  console.error("[mibbo-api] Unhandled RPC error:", error instanceof Error ? error.message : error);
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    status: 500,
    message: "Internal server error",
  });
}

