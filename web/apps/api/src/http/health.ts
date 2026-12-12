import { Hono } from "hono";
import type { Pool } from "pg";
import { probeDatabase } from "../db/pool.js";

/**
 * Adapted from research/rakazo/apps/api/src/http/health.ts.
 */
export const DATABASE_CHECK_TIMEOUT_MS = 1500;

export function healthRoutes(pool?: Pool) {
  const app = new Hono();
  let inFlight: Promise<boolean> | null = null;

  const probe = () => {
    if (!pool) return Promise.resolve(true);
    inFlight ??= probeDatabase(pool)
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/ready", async (c) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), DATABASE_CHECK_TIMEOUT_MS);
    });
    let databaseUp = false;
    try {
      databaseUp = await Promise.race([probe(), timeout]);
    } finally {
      clearTimeout(timer);
    }
    return c.json(
      { ok: databaseUp, ...(databaseUp ? {} : { database: "unreachable" }) },
      databaseUp ? 200 : 503,
    );
  });

  return app;
}

