import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { digest, manifest, probe } from "../hermes/business.js";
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

it("limits managed containers, keeps secrets off argv and refuses to adopt or stop foreign resources", () => {
  const m = manifest.parse({ mode: "docker", tenantId: randomUUID(), homeId: randomUUID(),
    version: "0.23.6", image: "example/hermes@sha256:" + "a".repeat(64), isolationReviewed: true,
    port: 16666, employees: [{ name: "Support", profile: "support", key: randomUUID() }] });
  const plan = digest(JSON.stringify(m));
  const commands: string[][] = [];
  let network = "", volume = "", container = "", label = plan, running = false;
  const run = (args: string[], input?: string) => {
    commands.push(args);
    if (args[1] === "ls") return args[0] === "network" ? network : args[0] === "volume" ? volume : container;
    if (args[1] === "inspect") return args[3] === "{{.State.Running}}" ? String(running) : label;
    if (args[0] === "network" && args[1] === "create") network = args.at(-1)!;
    if (args[0] === "volume" && args[1] === "create") volume = args.at(-1)!;
    if (args[0] === "run") expect(JSON.parse(input!).employees).toEqual(m.employees);
    if (args[0] === "create") container = args[2]!;
    if (args[0] === "start") running = true;
    return "";
  };
  const provider = randomUUID();
  prepare(m, provider, "test", run);
  prepare(m, provider, "test", run);
  const creates = commands.filter(args => args[0] === "create");
  expect(creates).toHaveLength(1);
  expect(creates[0]).toEqual(expect.arrayContaining(["127.0.0.1:16666:8642", "--read-only",
    "--memory", "--cpus", "--pids-limit", "--cap-drop", "ALL", "10000:10000", "no-new-privileges"]));
  expect(volume).toBe("mibbo-home-" + m.homeId);
  expect(network).toBe(container + "-net");
  expect(container).toBe("mibbo-" + m.tenantId);
  expect(commands.flat().join(" ")).not.toContain(m.employees[0]!.key);
  expect(commands.flat().join(" ")).not.toContain(provider);
  expect(commands.flat().join(" ")).not.toContain("docker.sock");
  label = "foreign";
  expect(() => prepare(m, provider, "test", run)).toThrow("Unowned");
  expect(() => stopManaged(m.tenantId, plan, run)).toThrow("Unowned");
  label = plan;
  stopManaged(m.tenantId, plan, run);
  expect(commands.at(-1)).toEqual(["stop", container]);
});
