import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { digest, manifest, probe, type Business } from "../hermes/business.js";
import { businessGateway } from "../testing/business-gateway.js";
import { prepare, stopManaged } from "./docker.js";

it("rejects aliases, unreviewed plans, duplicate keys, mismatched versions and unsafe Gateway policies", async () => {
  const g = await businessGateway(randomUUID());
  try {
    const { m } = g;
    const e = m.employees[0]!;
    for (const profile of ["", "default", "hermes", "Hermes", "../foo"]) {
      expect(manifest.safeParse({ ...m, employees: [{ ...e, profile }] }).success).toBe(false);
    }
    expect(manifest.safeParse({ ...m, isolationReviewed: false }).success).toBe(false);
    expect(manifest.safeParse({ ...m, employees: [e, { ...e, profile: "other" }] }).success).toBe(false);
    await probe(m, e);
    await expect(probe({ ...m, version: "0.23.4" }, e)).rejects.toThrow("version");
    await expect(probe(m, { ...e, key: randomUUID() })).rejects.toThrow();
    g.state.unsafe = true;
    await expect(probe(m, e)).rejects.toThrow("Unsafe");
    g.state.unsafe = false;
    g.state.defaultAccepts = true;
    await expect(probe(m, e)).rejects.toThrow("isolated");
    expect(g.calls).toEqual([]);
  } finally { g.close(); }
});

function engine(m: Business) {
  const commands: string[][] = [];
  const state = { network: "", volume: "", name: "", id: "", status: "", exit: 0,
    owner: digest(JSON.stringify(m)), conflict: false, detached: false, swapped: false };
  let sequence = 0;
  const run = (args: string[], input?: string) => {
    commands.push(args);
    if (args[1] === "ls") return args[0] === "network" ? state.network : args[0] === "volume" ? state.volume : state.name;
    if (args[1] === "inspect") {
      if (!args[3]?.includes(".State.Status")) return state.owner;
      const online = !state.detached && state.status === "running";
      return [state.id, "/" + state.name, state.owner, state.status, state.exit,
        JSON.stringify(online ? { [state.network]: { IPAddress: "172.22.0.2" } } : {}),
        JSON.stringify(online ? { "8642/tcp": [{ HostIp: "127.0.0.1", HostPort: String(m.port) }] } : {}),
      ].join("|");
    }
    if (args[1] === "create" && args[0] === "network") state.network = args.at(-1)!;
    if (args[1] === "create" && args[0] === "volume") state.volume = args.at(-1)!;
    if (args[0] === "run") {
      expect(JSON.parse(input!).employees).toEqual(m.employees);
      if (state.name) expect(args.join(" ")).toContain("/opt/data,readonly");
    }
    if (args[0] === "create") {
      expect(state.name).toBe("");
      state.name = args[2]!;
      state.status = "created";
      state.id = (++sequence).toString().padStart(64, "0");
      return state.id;
    }
    if (["start", "stop", "rm"].includes(args[0]!)) expect(args.at(-1)).toBe(state.id);
    if (args[0] === "start") {
      if (state.swapped) state.owner = "foreign";
      if (state.conflict) throw new Error("address already in use");
      state.status = "running";
    }
    if (args[0] === "stop") state.status = "exited";
    if (args[0] === "rm") {
      expect(args).toEqual(["rm", state.id]);
      expect(state.status).not.toBe("running");
      state.name = "";
    }
    return "";
  };
  return { run, commands, state };
}

function managed() {
  return manifest.parse({ mode: "docker", tenantId: randomUUID(), homeId: randomUUID(),
    version: "0.23.6", image: "example/hermes@sha256:" + "a".repeat(64), isolationReviewed: true,
    port: 16666, employees: [{ name: "Support", profile: "support", key: randomUUID() }] });
}

it("keeps limits and secrets, uses init and stops once by verified ID with a grace period", () => {
  const m = managed();
  const { commands, state, run } = engine(m);
  const plan = state.owner;
  const provider = randomUUID();
  prepare(m, provider, "test", run);
  prepare(m, provider, "test", run);
  const creates = commands.filter(args => args[0] === "create");
  expect(creates).toHaveLength(1);
  expect(creates[0]).toEqual(expect.arrayContaining(["127.0.0.1:16666:8642", "--read-only",
    "--memory", "--cpus", "--pids-limit", "--cap-drop", "ALL", "10000:10000", "no-new-privileges",
    "--init", "--stop-timeout", "45"]));
  expect(state.volume).toBe("mibbo-home-" + m.homeId);
  expect(state.network).toBe(state.name + "-net");
  expect(state.name).toBe("mibbo-" + m.tenantId);
  for (const secret of [m.employees[0]!.key, provider, "docker.sock"])
    expect(commands.flat().join(" ").includes(secret)).toBe(false);
  state.owner = "foreign";
  expect(() => prepare(m, provider, "test", run)).toThrow("Unowned");
  expect(() => stopManaged(m.tenantId, plan, run)).toThrow("Unowned");
  state.owner = plan;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    state.exit = 137;
    stopManaged(m.tenantId, plan, run);
    stopManaged(m.tenantId, plan, run);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("137"));
    expect(commands.filter(a => a[0] === "stop")).toEqual([["stop", "--time", "45", state.id]]);
  } finally { warn.mockRestore(); }
});

it.each(["conflict", "detached"] as const)("recovers %s on an identical retry and probes healthy", async failure => {
  const gateway = await businessGateway(randomUUID());
  try {
    const m = { ...managed(), tenantId: gateway.m.tenantId, employees: gateway.m.employees,
      port: gateway.m.port, version: gateway.m.version };
    const { commands, state, run } = engine(m);
    const key = randomUUID();
    state[failure] = true;
    expect(() => prepare(m, key, "test", run)).toThrow(/start failed|Missing managed network/);
    const failed = state.id;
    expect(commands.filter(a => a[0] === "rm")).toEqual([["rm", failed]]);
    state[failure] = false;
    prepare(m, key, "test", run);
    const recovered = state.id;
    expect(recovered).not.toBe(failed);
    await probe(m, m.employees[0]!);
    prepare(m, key, "test", run);
    expect(state.id).toBe(recovered);
    expect(commands.filter(a => a[0] === "start")).toHaveLength(2);
    for (const kind of ["network", "volume"]) {
      expect(commands.filter(a => a[0] === kind && a[1] === "create")).toHaveLength(1);
      expect(commands.some(a => a[0] === kind && a[1] === "rm")).toBe(false);
    }
  } finally { gateway.close(); }
});

it("replaces an already running container with stale bindings and refuses ownership changes during cleanup", () => {
  const m = managed();
  const { run, commands, state } = engine(m);
  const key = randomUUID();
  prepare(m, key, "test", run);
  state.detached = true;
  state.conflict = true;
  state.swapped = true;
  const original = state.id;
  expect(() => prepare(m, key, "test", run)).toThrow("Unowned");
  expect(commands.filter(a => a[0] === "rm")).toEqual([["rm", original]]);
});
