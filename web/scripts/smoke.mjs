import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const html = readFileSync("apps/web/dist/index.html", "utf8");
const script = html.match(/src="\/?(assets\/[^"]+\.js)"/);
assert(script && readFileSync(join("apps/web/dist", script[1])).length, "Missing web entry");

const dir = mkdtempSync(join(tmpdir(), "mibbo-smoke-"));
try {
  cpSync("apps/api/dist", dir, { recursive: true });
  const sql = readdirSync("apps/api/src/db/migrations").filter(f => f.endsWith(".sql"));
  assert(sql.length);
  for (const file of sql) {
    assert.deepEqual(readFileSync(join(dir, "db/migrations", file)),
      readFileSync(join("apps/api/src/db/migrations", file)));
  }
  const migration = await import(pathToFileURL(join(dir, "db/migrate.js")));
  assert.equal(typeof migration.runMigrations, "function");

  const child = spawn(process.execPath, ["--enable-source-maps", "index.js"], {
    cwd: dir,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      SystemRoot: process.env.SystemRoot, NODE_ENV: "production", API_PORT: "0",
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      DATABASE_URL: "postgres://smoke@127.0.0.1:1/unused",
      HERMES_BASE_URL: "http://127.0.0.1:1",
    },
  });
  const closed = once(child, "close");
  const timer = setTimeout(() => child.kill(), 15000);
  try {
    let healthy = false;
    for await (const line of createInterface({ input: child.stdout })) {
      const port = line.match(/\[mibbo-api\] listening on http:\/\/127\.0\.0\.1:(\d+)/)?.[1];
      if (!port) continue;
      const response = await fetch("http://127.0.0.1:" + port + "/health",
        { signal: AbortSignal.timeout(3000), redirect: "error" });
      assert(response.ok);
      assert.deepEqual(await response.json(), { ok: true });
      healthy = true;
      console.log("Web entry, packaged migrations and production API health passed.");
      break;
    }
    assert(healthy, "API did not report a healthy listener");
    assert(!child.killed && !child.signalCode, "API startup timed out");
  } finally {
    clearTimeout(timer);
    child.kill();
    await closed;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
