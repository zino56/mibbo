import { z } from "zod";
import { createPgPool } from "../db/pool.js";
import { readManifest } from "../hermes/business.js";
import { startManaged, stopManaged } from "./docker.js";
import { health, provision, retire } from "./provision.js";

async function main() {
  const [action, tenant] = process.argv.slice(2);
  const url = process.env.MIBBO_OPERATOR_DATABASE_URL;
  if (!url || !z.uuid().safeParse(tenant).success || !tenant ||
      !["provision", "health", "retire"].includes(action ?? ""))
    throw new Error("Invalid operator arguments");
  const pool = createPgPool(url, { max: 1 });
  try {
    if (action === "retire") {
      const row = await retire(pool, tenant);
      if (row.mode === "docker") stopManaged(tenant, row.plan);
    } else {
      const m = await readManifest(process.env.MIBBO_RUNTIME_DIR, tenant);
      if (action === "provision") console.info("Employees", await provision(pool, m, startManaged));
      else await health(pool, m);
      console.info("Hermes", m.version, m.mode);
    }
    console.info(action, tenant, "OK");
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  // Never print child_process errors, raw manifests or database connection details.
  console.error("Operator command failed. Check arguments, DB privileges, manifest, Docker and Gateway policy.");
  process.exitCode = 1;
});
