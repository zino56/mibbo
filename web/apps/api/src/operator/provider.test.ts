import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { expect, it } from "vitest";
import { digest, manifest } from "../hermes/business.js";
import { prepare } from "./docker.js";
import { providerBaseUrl } from "./provider.js";

it("accepts explicit operator endpoints and rejects unsafe URL and dotenv syntax", () => {
  expect(providerBaseUrl(undefined)).toBeUndefined();
  expect(providerBaseUrl("https://Models.example.com/v1/")).toBe("https://models.example.com/v1");
  expect(providerBaseUrl("http://10.231.0.1:18999/v1")).toBe("http://10.231.0.1:18999/v1");
  for (const raw of ["", "ftp://bad", "https://user:secret@example.org", "https://host?token=x",
    "https://host/#frag", "https://host/../x", "https://host/%0a", "https://host:0/v1",
    "https://host:65536", "https://host\nKEY=value", "https://host\\evil", "http://example.org",
    "http://169.254.169.254:8080", "http://127.1:8080", "http://10.0.0.1", "http://8.8.8.8:8080"]) {
    expect(() => providerBaseUrl(raw)).toThrow("Invalid operator model endpoint");
  }
});

it("initializes separate business keys, reaches only the fake provider and refuses endpoint or key drift", async () => {
  const root = mkdtempSync(join(tmpdir(), "mibbo-provider-"));
  const keys = [randomUUID(), randomUUID()];
  const seen: number[] = [];
  const fake = createServer((req, res) => {
    seen.push(keys.findIndex(key => req.headers.authorization === "Bearer " + key));
    res.writeHead(req.url === "/v1/chat/completions" ? 200 : 404).end();
  });
  try {
    await new Promise<void>(resolve => fake.listen(0, "127.0.0.1", resolve));
    const address = fake.address();
    if (!address || typeof address === "string") throw new Error("No local fake provider");
    const endpoint = "http://127.0.0.1:" + address.port + "/v1";
    for (const [i, provider] of keys.entries()) {
      const m = manifest.parse({ mode: "docker", tenantId: randomUUID(), homeId: randomUUID(),
        version: "0.23.6", image: "example/hermes@sha256:" + "a".repeat(64), isolationReviewed: true,
        port: 16666 + i, employees: ["support", "billing"].map(profile => ({ name: profile, profile, key: randomUUID() })) });
      expect(manifest.safeParse({ ...m, baseUrl: endpoint }).success).toBe(false);
      let home = mkdtempSync(join(root, "home-"));
      // Run the production initializer up to the container boundary. Substitute
      // only the mount root and Linux UID calls. No host ownership changes.
      function init(key: string, base?: string) {
        const run = (args: string[], input?: string) => {
          if (args[1] === "ls") return args[0] === "network" ? "mibbo-" + m.tenantId + "-net"
            : args[0] === "volume" ? "mibbo-home-" + m.homeId : "";
          if (args[1] === "inspect") return digest(JSON.stringify(m));
          if (args[0] !== "run" || !input) throw new Error("Unexpected Docker call");
          expect(args.join(" ").includes(key)).toBe(false);
          const code = args.at(-1)!.replace("pathlib.Path('/opt/data')", "pathlib.Path.cwd()")
            .replace(/if not data\['verify'\]:\n    os\.chown[\s\S]*?os\.umask/, "os.umask");
          if (code.includes("os.chown") || code.includes("/opt/data")) throw new Error("Unsafe fixture");
          const result = spawnSync(process.platform === "win32" ? "python" : "python3",
            ["-I", "-B", "-c", code], { cwd: home, input, encoding: "utf8" });
          if (result.error) throw result.error;
          if (result.status !== 0) throw new Error(result.stderr.includes("configuration drift") ? "drift" : "initializer failed");
          throw new Error("initialized");
        };
        prepare(m, key, "test", run, base);
      }
      if (i === 0) {
        expect(() => init(provider)).toThrow("initialized");
        const original = parseEnv(readFileSync(join(home, "profiles/support/.env"), "utf8"));
        expect(Object.keys(original).sort()).toEqual(["API_SERVER_KEY", "OPENAI_API_KEY"]);
        expect(() => init(provider, endpoint)).toThrow("drift");
        home = mkdtempSync(join(root, "custom-"));
      }
      expect(() => init(provider, endpoint)).toThrow("initialized");
      expect(() => init(provider, endpoint)).toThrow("initialized");
      expect(() => init(provider, "https://other.example/v1")).toThrow("drift");
      expect(() => init(randomUUID(), endpoint)).toThrow("drift");
      for (const employee of m.employees) {
        const env = parseEnv(readFileSync(join(home, "profiles", employee.profile, ".env"), "utf8"));
        expect(env.OPENAI_BASE_URL).toBe(endpoint);
        expect(env.API_SERVER_KEY === employee.key).toBe(true);
        const reply = await fetch(endpoint + "/chat/completions", {
          method: "POST", headers: { Authorization: "Bearer " + env.OPENAI_API_KEY },
        });
        expect(reply.ok).toBe(true);
      }
    }
    expect(seen).toEqual([0, 0, 1, 1]);
  } finally {
    fake.close();
    fake.closeAllConnections();
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
