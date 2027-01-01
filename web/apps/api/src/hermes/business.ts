import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import { z } from "zod";
import { withTenantTransaction, type TenantContext } from "../db/rls.js";
import { HttpHermesRuntime } from "./runtime.js";

const profileSlug = z.string().regex(/^[a-z][a-z0-9_-]{0,30}$/)
  .refine(name => !["default", "hermes"].includes(name));
export const manifest = z.object({
  tenantId: z.uuid(),
  homeId: z.uuid(),
  port: z.number().int().min(1024).max(65535),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).refine(v => v !== "0.0.0"),
  mode: z.enum(["attach", "docker"]),
  image: z.string().regex(/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/).optional(),
  isolationReviewed: z.literal(true),
  employees: z.array(z.object({
    name: z.string().trim().min(1).max(100),
    profile: profileSlug,
    key: z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/),
  }).strict()).min(1).max(32),
}).strict().refine(m => (m.mode === "docker") === Boolean(m.image) &&
  new Set(m.employees.map(e => e.profile)).size === m.employees.length &&
  new Set(m.employees.map(e => e.key)).size === m.employees.length);

export type Business = z.infer<typeof manifest>;
export type Employee = Business["employees"][number];
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const origin = (m: Business) => "http://127.0.0.1:" + m.port;

export async function readManifest(dir: string | undefined, tenantId: string) {
  if (!dir || !z.uuid().safeParse(tenantId).success) throw new Error("Missing runtime configuration");
  const data = manifest.parse(JSON.parse(await readFile(join(dir, tenantId + ".json"), "utf8")));
  if (data.tenantId !== tenantId) throw new Error("Runtime tenant mismatch");
  return data;
}

// Match the gateway's authenticated capability and toolset envelopes, never a
// dashboard port or a generic 200. The default profile must reject this key.
export async function probe(m: Business, employee: Employee) {
  const prefix = "/p/" + profileSlug.parse(employee.profile);
  const signal = AbortSignal.timeout(8000);
  const request = (path: string, auth = true) => fetch(origin(m) + path, {
    redirect: "error", signal,
    headers: auth ? { Authorization: "Bearer " + employee.key } : {},
  });
  const json = async (path: string, auth = true) => {
    const res = await request(path, auth);
    if (res.status !== 200) throw new Error("Gateway probe rejected");
    return res.json();
  };
  const health = z.object({ platform: z.string(), status: z.string(), version: z.string() }).parse(await json("/health", false));
  if (health.platform !== "hermes-agent" || health.status !== "ok" || health.version !== m.version)
    throw new Error("Incompatible Hermes version");
  for (const res of [await request("/v1/toolsets"), await request(prefix + "/v1/toolsets", false)]) {
    await res.body?.cancel();
    if (res.status !== 401) throw new Error("Profile authentication is not isolated");
  }
  const endpoint = z.object({ method: z.string(), path: z.string() });
  const caps = z.object({ platform: z.string(), auth: z.object({ type: z.string(), required: z.boolean() }),
    endpoints: z.object({ session_create: endpoint, session_chat_stream: endpoint }),
  }).parse(await json(prefix + "/v1/capabilities"));
  if (caps.platform !== "hermes-agent" || caps.auth?.required !== true ||
      caps.auth.type !== "bearer" || caps.endpoints?.session_create?.method !== "POST" ||
      caps.endpoints.session_create.path !== "/api/sessions" ||
      caps.endpoints.session_chat_stream?.method !== "POST" ||
      caps.endpoints.session_chat_stream.path !== "/api/sessions/{session_id}/chat/stream")
    throw new Error("Missing authenticated session API");
  const sessions = await request(prefix + "/api/sessions?limit=1");
  await sessions.body?.cancel();
  if (sessions.status !== 200 || !sessions.headers.get("content-type")?.includes("application/json"))
    throw new Error("Session API unavailable");
  const tools = z.object({ platform: z.string(), data: z.unknown() }).parse(await json(prefix + "/v1/toolsets"));
  const entries = z.array(z.object({
    name: z.string(), enabled: z.boolean(), tools: z.array(z.string()),
  })).min(1).parse(tools.data);
  const enabled = entries.filter(t => t.enabled);
  if (tools.platform !== "api_server" || enabled.length !== 1 ||
      enabled[0]?.name !== "memory" || enabled[0].tools.length !== 1 ||
      enabled[0].tools[0] !== "memory") throw new Error("Unsafe Hermes tools");
}

export async function resolveBusiness(pool: Pool, ctx: TenantContext, employeeId: string,
  dir: string | undefined) {
  const binding = await withTenantTransaction(pool, ctx, async client =>
    (await client.query(`select r.*, p.profile, p.key_digest from business_runtimes r
       left join employee_profiles p on p.tenant_id = r.tenant_id and p.employee_id = $2
       where r.tenant_id = $1`, [ctx.tenantId, employeeId])).rows[0]);
  if (!binding) return null;
  if (!binding.active || !binding.profile) throw new Error("Inactive or unassigned employee");
  const m = await readManifest(dir, ctx.tenantId);
  const employee = m.employees.find(e => e.profile === binding.profile);
  if (binding.plan !== digest(JSON.stringify(m)) || !employee || digest(employee.key) !== binding.key_digest || m.port !== binding.port ||
      m.version !== binding.version || m.mode !== binding.mode || m.homeId !== binding.home_id)
    throw new Error("Runtime configuration mismatch");
  return { profile: employee.profile, check: () => probe(m, employee),
    runtime: new HttpHermesRuntime({ baseUrl: origin(m), apiKey: employee.key,
      isExactDevelopment: false, defaultProfile: employee.profile }) };
}
