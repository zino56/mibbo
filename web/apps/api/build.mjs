import { cpSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/index.ts", "src/db/migrate.ts", "src/operator/main.ts"],
  outbase: "src",
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // CommonJS dependencies such as pg require Node built-ins.
  banner: { js: 'import { createRequire as makeRequire } from "node:module"; const require = makeRequire(import.meta.url);' },
  sourcemap: "external",
});
writeFileSync("dist/package.json", '{"type":"module"}\n');
cpSync("src/db/migrations", "dist/db/migrations", { recursive: true });
