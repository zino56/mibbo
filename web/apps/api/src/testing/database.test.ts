import { execFileSync } from "node:child_process";
import type { PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrateClient } from "../db/migrate.js";
import { migrateVerifiedFixture, requireDockerMode, startTestDatabase } from "./database.js";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));
vi.mock("../db/migrate.js", () => ({ migrateClient: vi.fn() }));

const fixture = { database: "mibbo_test_example", server: "cluster", marker: "marker" };

function connection(role: string, changes: Record<string, unknown> = {}) {
  const query = vi.fn(async () => ({
    rows: [{
      ...fixture, username: role, login: role, major: 16, port: 5432,
      owner: "mibbo_owner", privileged: false, ...changes,
    }],
  }));
  return { query, client: { query } as unknown as PoolClient };
}

describe("disposable database guard", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("fails explicit integration setup when Docker cannot start the container", async () => {
    vi.stubEnv("MIBBO_TEST_DATABASE", "docker");
    vi.stubEnv("TEST_DATABASE_URL", undefined);
    vi.stubEnv("TEST_MIGRATION_DATABASE_URL", undefined);
    vi.mocked(execFileSync).mockImplementationOnce(() => {
      throw new Error("Docker engine unavailable");
    });
    await expect(startTestDatabase()).rejects.toThrow("Docker run failed");
    expect(execFileSync).toHaveBeenCalledTimes(1);
    expect(migrateClient).not.toHaveBeenCalled();
  });

  it("stops only its new container if port verification fails", async () => {
    vi.stubEnv("MIBBO_TEST_DATABASE", "docker");
    vi.stubEnv("TEST_DATABASE_URL", undefined);
    vi.stubEnv("TEST_MIGRATION_DATABASE_URL", undefined);
    const id = "a".repeat(64);
    const docker = vi.mocked(execFileSync);
    docker.mockReturnValueOnce(id).mockReturnValueOnce("0.0.0.0:5432").mockReturnValueOnce(id);
    await expect(startTestDatabase()).rejects.toThrow("loopback-only");
    expect(docker.mock.calls.map((call) => call[1])).toEqual([
      expect.arrayContaining(["run", "--rm", "postgres:16-alpine"]),
      ["port", id, "5432/tcp"],
      ["stop", "--time", "5", id],
    ]);
    expect(migrateClient).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { DATABASE_URL: "deployment", MIGRATION_DATABASE_URL: "deployment" },
    { MIBBO_TEST_DATABASE: "external" },
    { MIBBO_TEST_DATABASE: "docker", TEST_DATABASE_URL: "external" },
    { MIBBO_TEST_DATABASE: "docker", TEST_MIGRATION_DATABASE_URL: "external" },
  ])("refuses implicit or external setup %#", (config) => {
    expect(() => requireDockerMode(config)).toThrow();
    expect(migrateClient).not.toHaveBeenCalled();
  });

  for (const target of ["owner", "app"]) {
    it.each([
      { database: "mibbo" }, { server: "another-cluster" }, { marker: null },
      { marker: "wrong" }, { major: 15 }, { port: 1234 }, { privileged: true },
      { owner: "postgres" }, { username: "postgres" }, { login: "postgres" },
    ])("rejects mismatched " + target + " identity %# before writes", async (change) => {
      const owner = connection("mibbo_owner", target === "owner" ? change : {});
      const app = connection("mibbo_app", target === "app" ? change : {});
      await expect(migrateVerifiedFixture(owner.client, app.client, fixture)).rejects.toThrow();
      expect(migrateClient).not.toHaveBeenCalled();
      for (const call of [...owner.query.mock.calls, ...app.query.mock.calls]) {
        expect(String(call)).toMatch(/^\s*select /i);
        expect(String(call)).not.toMatch(/truncate|alter |drop |create |delete |insert /i);
      }
    });
  }

  it("migrates only the verified owner connection", async () => {
    const owner = connection("mibbo_owner");
    const app = connection("mibbo_app");
    await migrateVerifiedFixture(owner.client, app.client, fixture);
    expect(migrateClient).toHaveBeenCalledExactlyOnceWith(owner.client);
    expect(app.query).toHaveBeenCalledTimes(1);
  });
});
