import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createPgPool } from "./db/pool.js";
import { loadEnv } from "./env.js";

const env = loadEnv();
const pool = createPgPool(env.databaseUrl);
const { app } = createApp({ env, pool });

const server = serve(
  {
    fetch: app.fetch,
    port: env.apiPort,
    hostname: "127.0.0.1",
  },
  (info) => {
    console.info(`[mibbo-api] listening on http://127.0.0.1:${info.port}`);
  },
);

const shutdown = async () => {
  server.close();
  await pool.end();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

