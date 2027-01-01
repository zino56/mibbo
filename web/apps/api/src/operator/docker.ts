import { providerBaseUrl } from "./provider.js";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { digest, probe, type Business } from "../hermes/business.js";

// A short-lived, networkless initializer receives secrets only on stdin.
// Drop root before writing profile files. Never replace a differing config.
const initialize = `
import json, os, pathlib, sys
root = pathlib.Path('/opt/data')
data = json.load(sys.stdin)
if not data['verify']:
    os.chown(root, 10000, 10000)
    os.setgroups([])
    os.setgid(10000)
    os.setuid(10000)
os.umask(0o077)
def put(path, text):
    if path.exists():
        if path.read_text() != text:
            raise RuntimeError("configuration drift")
        return
    if data['verify']:
        raise RuntimeError('missing profile configuration')
    tmp = path.with_suffix('.pending')
    tmp.write_text(text)
    tmp.replace(path)
put(root / 'config.yaml', json.dumps(dict(gateway=dict(multiplex_profiles=True), platform_toolsets=dict(api_server=[]))))
if not (root / '.env').exists():
    put(root / '.env', "API_SERVER_KEY=" + data["primary"] + "\\nAPI_SERVER_ENABLED=true\\nAPI_SERVER_HOST=0.0.0.0\\nAPI_SERVER_PORT=8642\\n")
for e in data['employees']:
    home = root / 'profiles' / e['profile']
    if not data['verify']:
        home.mkdir(parents=True, exist_ok=True)
    put(home / 'config.yaml', json.dumps(dict(platform_toolsets=dict(api_server=['memory']), mcp_servers={}, model=data['model'])))
    endpoint = ("OPENAI_BASE_URL=" + data['baseUrl'] + "\\n") if data.get('baseUrl') else ""
    put(home / '.env', "API_SERVER_KEY=" + e['key'] + "\\nOPENAI_API_KEY=" + data['provider'] + "\\n" + endpoint)
`;

type Run = (args: string[], input?: string) => string;
const docker: Run = (args, input) => execFileSync("docker", args, {
  input, encoding: "utf8", stdio: "pipe", timeout: 60_000,
}).trim();

function owned(run: Run, name: string, plan: string, kind = "container") {
  const names = kind === "container"
    ? run(["container", "ls", "-a", "--format", "{{.Names}}"])
    : run([kind, "ls", "--format", "{{.Name}}"]);
  if (!names.split(/\r?\n/).includes(name)) return false;
  const label = run([kind, "inspect", "--format",
    '{{index .' + (kind === "container" ? "Config." : "") + 'Labels "mibbo.plan"}}', name]);
  if (label !== plan) throw new Error("Unowned Docker resource");
  return true;
}

export function stopManaged(tenantId: string, plan: string, run = docker) {
  const name = "mibbo-" + tenantId;
  if (owned(run, name, plan)) run(["stop", name]);
}

export function prepare(m: Business, provider: string, model: string, run = docker, endpoint?: string) {
  const baseUrl = providerBaseUrl(endpoint);
  if (!m.image || !/^[A-Za-z0-9_-]{16,512}$/.test(provider) || !/^[a-zA-Z0-9._-]{1,100}$/.test(model))
    throw new Error("Missing managed model credentials");
  const name = "mibbo-" + m.tenantId;
  const volume = "mibbo-home-" + m.homeId;
  const plan = digest(JSON.stringify(m));
  const label = "mibbo.plan=" + plan;
  const network = name + "-net";
  const exists = owned(run, name, plan);
  if (!owned(run, network, plan, "network")) {
    if (exists) throw new Error("Missing managed network");
    run(["network", "create", "--label", label, network]);
    if (!owned(run, network, plan, "network")) throw new Error("Network ownership failed");
  }
  const storage = owned(run, volume, plan, "volume");
  if (exists && !storage) throw new Error("Missing managed storage");
  if (!storage) {
    run(["volume", "create", "--label", label, volume]);
    if (!owned(run, volume, plan, "volume")) throw new Error("Volume ownership failed");
  }
  const limits = ["--read-only", "--memory", "2g", "--cpus", "1", "--pids-limit", "256",
      "--security-opt", "no-new-privileges", "--cap-drop", "ALL", "--tmpfs", "/tmp:rw,nosuid,size=128m",
      "--mount", "type=volume,src=" + volume + ",dst=/opt/data"];
  // Reconcile the volume even when Docker already has a running container.
  const initLimits = exists
    ? limits.map(arg => arg.startsWith("type=volume,") ? arg + ",readonly" : arg)
    : limits;
  run(["run", "--rm", "-i", "--network", "none", ...initLimits,
      ...(exists ? ["--user", "10000:10000"] : ["--cap-add", "CHOWN", "--cap-add", "SETUID", "--cap-add", "SETGID"]),
      "--entrypoint", "/opt/hermes/.venv/bin/python", m.image, "-c", initialize],
      JSON.stringify({ verify: exists, baseUrl, employees: m.employees, primary: randomBytes(32).toString("hex"),
        provider, model: { provider: "openai", default: model } }));
  if (!exists) {
    run(["create", "--name", name, "--network", network, "--label", label, ...limits, "--user", "10000:10000",
      "--restart", "unless-stopped", "--env", "HOME=/opt/data", "--publish", "127.0.0.1:" + m.port + ":8642",
      "--entrypoint", "/opt/hermes/.venv/bin/hermes", m.image, "gateway", "run"]);
  }
  if (run(["container", "inspect", "--format", "{{.State.Running}}", name]) !== "true")
    run(["start", name]);
}

export async function startManaged(m: Business) {
  prepare(m, process.env.MIBBO_MODEL_KEY ?? "", process.env.MIBBO_MODEL ?? "", docker, process.env.MIBBO_MODEL_BASE_URL);
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      await probe(m, m.employees[0]!);
      return;
    } catch {
      await wait(1000);
    }
  }
  throw new Error("Managed Gateway not ready");
}
