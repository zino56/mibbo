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

const grace = "45";

// Inspect only identity, lifecycle and attachment metadata. Use the immutable
// container ID for every mutation, including recovery after a failed start.
function inspect(run: Run, ref: string, name: string, plan: string) {
  const format = '{{.Id}}|{{.Name}}|{{index .Config.Labels "mibbo.plan"}}|{{.State.Status}}|{{.State.ExitCode}}|{{json .NetworkSettings.Networks}}|{{json .NetworkSettings.Ports}}';
  const [id, actual, owner, status, exit, networks, ports] =
    run(["container", "inspect", "--format", format, ref]).split("|");
  if (!id || !/^[a-f0-9]{64}$/.test(id) || actual !== "/" + name || owner !== plan ||
      (ref !== name && id !== ref) || !status || !networks || !ports)
    throw new Error("Unowned Docker container");
  return { id, status, exit, networks: JSON.parse(networks), ports: JSON.parse(ports) };
}

function attached(state: ReturnType<typeof inspect>, network: string, port: number) {
  const bindings = state.ports?.["8642/tcp"];
  return state.status === "running" && Object.keys(state.networks ?? {}).length === 1 &&
    Boolean(state.networks[network]?.IPAddress) && bindings?.length === 1 &&
    bindings[0].HostIp === "127.0.0.1" && bindings[0].HostPort === String(port);
}

function stop(run: Run, id: string, name: string, plan: string) {
  const state = inspect(run, id, name, plan);
  if (state.status === "running" || state.status === "restarting") {
    run(["stop", "--time", grace, id]);
    const stopped = inspect(run, id, name, plan);
    if (stopped.status !== "exited") throw new Error("Container did not stop");
    if (stopped.exit === "137") console.warn("Managed Gateway exited 137. Check shutdown and memory limits.");
  }
}

function removeStopped(run: Run, id: string, name: string, plan: string) {
  const state = inspect(run, id, name, plan);
  if (!["created", "exited"].includes(state.status)) throw new Error("Container is not stopped");
  run(["rm", id]); // No force, no volume removal, even if a concurrent start races us.
}

export function stopManaged(tenantId: string, plan: string, run = docker) {
  const name = "mibbo-" + tenantId;
  if (owned(run, name, plan)) stop(run, inspect(run, name, name, plan).id, name, plan);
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
  const hadNetwork = owned(run, network, plan, "network");
  if (!hadNetwork) {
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
  let current = exists ? inspect(run, name, name, plan) : undefined;
  if (current && attached(current, network, m.port)) return;

  // Some engines retain a created container after bind failure, or even
  // report it running with no published ports. Rebuild just that container.
  if (current && (current.status === "created" || current.status === "running" || !hadNetwork)) {
    stop(run, current.id, name, plan);
    removeStopped(run, current.id, name, plan);
    current = undefined;
  }
  if (!current) {
    const id = run(["create", "--name", name, "--network", network, "--label", label, ...limits,
      "--user", "10000:10000", "--init", "--stop-timeout", grace,
      "--restart", "unless-stopped", "--env", "HOME=/opt/data", "--publish", "127.0.0.1:" + m.port + ":8642",
      "--entrypoint", "/opt/hermes/.venv/bin/hermes", m.image, "gateway", "run"]);
    current = inspect(run, id, name, plan);
  }
  if (!["created", "exited"].includes(current.status)) throw new Error("Unexpected managed container state");
  try {
    run(["start", current.id]);
  } catch {
    // Do not remove a container that actually started despite a CLI timeout.
    removeStopped(run, current.id, name, plan);
    throw new Error("Managed start failed. Check port availability and retry the same plan.");
  }
  if (!attached(inspect(run, current.id, name, plan), network, m.port)) {
    stop(run, current.id, name, plan);
    removeStopped(run, current.id, name, plan);
    throw new Error("Missing managed network or port. Retry the same plan.");
  }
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
