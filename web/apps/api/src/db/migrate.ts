import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import { createPgPool } from "./pool.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "migrations");

export async function runMigrations(connectionString: string): Promise<string[]> {
  const pool = createPgPool(connectionString, { max: 2 });
  try {
    const client = await pool.connect();
    try {
      return await migrateClient(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

// Tests use the exact connection whose fixture identity was verified.
export async function migrateClient(client: PoolClient): Promise<string[]> {
  const applied: string[] = [];
  await client.query(`
    create table if not exists "_mibbo_migrations" (
      "name" text primary key,
      "applied_at" timestamptz not null default CURRENT_TIMESTAMP
    )
  `);
  const existing = await client.query<{ name: string }>(`select "name" from "_mibbo_migrations"`);
  const seen = new Set(existing.rows.map((r) => r.name));
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    if (seen.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(`insert into "_mibbo_migrations" ("name") values ($1)`, [file]);
      await client.query("COMMIT");
      applied.push(file);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
  return applied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error("MIGRATION_DATABASE_URL or DATABASE_URL is required");
    process.exit(1);
  }
  runMigrations(url)
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `Applied migrations: ${applied.join(", ")}`
          : "Database migrations already up to date.",
      );
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}

