import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import { migrateClient } from "../db/migrate.js";
import { createPgPool } from "../db/pool.js";

export const integrationEnabled = process.env.MIBBO_TEST_DATABASE === "docker";

type Fixture = { database: string; server: string; marker: string };

export function requireDockerMode(env: NodeJS.ProcessEnv) {
  if (env.MIBBO_TEST_DATABASE !== "docker" ||
      env.TEST_DATABASE_URL !== undefined || env.TEST_MIGRATION_DATABASE_URL !== undefined) {
    throw new Error("Use test:integration with local Docker and no external test URLs.");
  }
}

// Only the new container receives the bootstrap SQL. Network connections must
// independently prove their cluster, database, marker and least-privilege roles.
async function verify(client: PoolClient, expected: Fixture, role: "mibbo_owner" | "mibbo_app") {
  const { rows } = await client.query(`
    select current_database() as database, current_setting('cluster_name') as server,
           shobj_description(d.oid, 'pg_database') as marker,
           current_user as username, session_user as login,
           pg_get_userbyid(d.datdba) as owner,
           current_setting('server_version_num')::int / 10000 as major,
           inet_server_port() as port,
           (r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolreplication
             or exists(select 1 from pg_auth_members where member = r.oid)) as privileged
    from pg_database d join pg_roles r on r.rolname = current_user
    where d.datname = current_database()
  `);
  const row = rows[0];
  if (rows.length !== 1 || row.database !== expected.database || row.server !== expected.server ||
      row.marker !== expected.marker || row.major !== 16 || row.port !== 5432 ||
      row.username !== role || row.login !== role || row.owner !== "mibbo_owner" ||
      row.privileged !== false) {
    throw new Error("Disposable PostgreSQL identity or role check failed.");
  }
}

export async function migrateVerifiedFixture(owner: PoolClient, app: PoolClient, expected: Fixture) {
  await verify(owner, expected, "mibbo_owner");
  await verify(app, expected, "mibbo_app");
  await migrateClient(owner);
}

function docker(args: string[], input?: string, password?: string): string {
  // Do not propagate child errors containing SQL or generated passwords.
  try {
    return execFileSync("docker", args, {
      input, encoding: "utf8", stdio: "pipe", timeout: 120_000,
      env: password ? { ...process.env, POSTGRES_PASSWORD: password } : process.env,
    }).trim();
  } catch {
    throw new Error(`Docker ${args[0]} failed. Check the local Linux engine and postgres:16-alpine image.`);
  }
}

function token() {
  return randomBytes(16).toString("hex");
}

export interface TestDatabase {
  ownerPool: Pool;
  appPool: Pool;
  appUrl: string;
  close(): Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  requireDockerMode(process.env);
  const fixture = { database: "mibbo_test_" + token(), server: token(), marker: token() };
  const ownerPassword = token();
  const appPassword = token();
  const id = docker([
    "run", "--rm", "-d", "--label", "mibbo.disposable=" + fixture.marker,
    "--tmpfs", "/var/lib/postgresql/data", "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_PASSWORD", "postgres:16-alpine", "-c", "cluster_name=" + fixture.server,
  ], undefined, token());
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Invalid Docker container ID.");

  const pools: Pool[] = [];
  const close = async () => {
    try {
      await Promise.all(pools.map((pool) => pool.end()));
    } finally {
      // The full ID came from this invocation. --rm removes its temporary storage.
      docker(["stop", "--time", "5", id]);
    }
  };

  try {
    const binding = docker(["port", id, "5432/tcp"]);
    if (!/^127\.0\.0\.1:\d+$/.test(binding)) throw new Error("Expected loopback-only PostgreSQL.");
    for (let attempt = 0; ; attempt++) {
      try {
        docker(["exec", id, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
        break;
      } catch (error) {
        if (attempt >= 60) throw error;
        await delay(500);
      }
    }

    // All interpolations are generated hexadecimal values, never user input.
    docker(["exec", "-i", id, "psql", "-X", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], `
      CREATE ROLE mibbo_owner LOGIN PASSWORD '${ownerPassword}';
      CREATE ROLE mibbo_app LOGIN PASSWORD '${appPassword}';
      CREATE DATABASE ${fixture.database} OWNER mibbo_owner;
      COMMENT ON DATABASE ${fixture.database} IS '${fixture.marker}';
    `);
    const ownerUrl = `postgresql://mibbo_owner:${ownerPassword}@${binding}/${fixture.database}`;
    const appUrl = `postgresql://mibbo_app:${appPassword}@${binding}/${fixture.database}`;
    const ownerPool = createPgPool(ownerUrl, { max: 2 });
    const appPool = createPgPool(appUrl, { max: 5 });
    pools.push(ownerPool, appPool);
    const owner = await ownerPool.connect();
    try {
      const app = await appPool.connect();
      try {
        await migrateVerifiedFixture(owner, app, fixture);
      } finally {
        app.release();
      }
    } finally {
      owner.release();
    }
    return { ownerPool, appPool, appUrl, close };
  } catch (error) {
    await close();
    throw error;
  }
}
