import { fileURLToPath } from "node:url";
import { createPgPool } from "./pool.js";

/**
 * Set or rotate the `mibbo_app` role password from `MIBBO_APP_DB_PASSWORD`.
 *
 * Security note: PostgreSQL `log_statement` must NOT be set to `"ddl"` or
 * `"all"` on any shared server, because `ALTER ROLE ... PASSWORD` would be
 * written to the server logs in plaintext.
 */
export async function setupAppRolePassword(
  ownerConnectionString: string,
  appPassword: string,
): Promise<void> {
  if (!appPassword) {
    throw new Error("MIBBO_APP_DB_PASSWORD is required");
  }
  const pool = createPgPool(ownerConnectionString, { max: 1 });
  try {
    const { rows } = await pool.query<{ sql: string }>(
      "SELECT format('ALTER ROLE mibbo_app WITH LOGIN PASSWORD %L', $1::text) AS sql",
      [appPassword],
    );
    const stmt = rows[0]?.sql;
    if (!stmt) {
      throw new Error("Failed to format ALTER ROLE statement");
    }
    await pool.query(stmt);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  const password = process.env.MIBBO_APP_DB_PASSWORD;
  if (!url) {
    console.error("MIGRATION_DATABASE_URL or DATABASE_URL is required");
    process.exit(1);
  }
  if (!password) {
    console.error("MIBBO_APP_DB_PASSWORD is required");
    process.exit(1);
  }
  setupAppRolePassword(url, password)
    .then(() => console.log("Updated mibbo_app role password."))
    .catch((err) => {
      const message = err instanceof Error ? err.message : "Unknown error";
      console.error("Role setup failed:", message);
      process.exit(1);
    });
}

