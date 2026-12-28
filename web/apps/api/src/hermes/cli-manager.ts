import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_CLI_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;
const SAFE_ENV_KEYS = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "LANG",
  "LC_ALL",
  "SystemRoot",
  "TMPDIR",
  "TEMP",
  "TMP",
] as const;

export type CliCommandKey =
  | "profile.list"
  | "config.check"
  | "gateway.status";

const CLI_ALLOWLIST: Record<CliCommandKey, { args: readonly string[]; mutating: boolean }> = {
  "profile.list": { args: ["profile", "list"], mutating: false },
  "config.check": { args: ["config", "check"], mutating: false },
  "gateway.status": { args: ["gateway", "status"], mutating: false },
};

export interface CliExecResult {
  ok: boolean;
  stdout: string;
  exitCode: number | null;
}

export interface CliActor {
  userId: string;
  tenantRole: string;
}

export type CliRunner = (
  bin: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;

const defaultRunner: CliRunner = async (bin, args, options) => {
  return execFileAsync(bin, [...args], {
    timeout: options.timeout,
    maxBuffer: options.maxBuffer,
    env: options.env,
    windowsHide: true,
  });
};

export class HermesCliManager {
  private readonly bin: string;
  private readonly hermesHome: string | undefined;
  private readonly runner: CliRunner;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(options: {
    bin?: string;
    hermesHome?: string;
    runner?: CliRunner;
  } = {}) {
    this.bin = options.bin?.trim() || process.env.HERMES_BIN?.trim() || "hermes";
    this.hermesHome =
      options.hermesHome?.trim() ||
      process.env.HERMES_HOME?.trim() ||
      (process.platform === "linux" ? "/data/home/.hermes" : undefined);
    this.runner = options.runner ?? defaultRunner;
  }

  private assertAuthorized(actor: CliActor): void {
    if (actor.tenantRole !== "owner" && actor.tenantRole !== "admin") {
      throw new Error("Operator authorization required.");
    }
  }

  private serializeMutation<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(fn, fn);
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async runAllowlisted(
    key: CliCommandKey,
    actor: CliActor,
  ): Promise<CliExecResult> {
    this.assertAuthorized(actor);
    const spec = CLI_ALLOWLIST[key];
    if (!spec) {
      throw new Error("Disallowed Hermes CLI command.");
    }

    const execute = async (): Promise<CliExecResult> => {
      const env: NodeJS.ProcessEnv = {};
      for (const k of SAFE_ENV_KEYS) {
        const v = process.env[k];
        if (v !== undefined) env[k] = v;
      }
      if (this.hermesHome) {
        env.HERMES_HOME = this.hermesHome;
      }

      const args = [...spec.args];
      try {
        const { stdout } = await this.runner(this.bin, args, {
          timeout: DEFAULT_CLI_TIMEOUT_MS,
          maxBuffer: DEFAULT_MAX_OUTPUT_BYTES,
          env,
        });
        console.info(`[hermes-cli] ok cmd=${key} actor=${actor.userId}`);
        return { ok: true, stdout: stdout.slice(0, DEFAULT_MAX_OUTPUT_BYTES), exitCode: 0 };
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err && typeof err.code === "number"
            ? err.code
            : null;
        console.warn(`[hermes-cli] failed cmd=${key} actor=${actor.userId} code=${String(code)}`);
        return { ok: false, stdout: "", exitCode: code };
      }
    };

    return spec.mutating ? this.serializeMutation(execute) : execute();
  }

  async getReadOnlySummary(actor: CliActor): Promise<{
    available: boolean;
    gatewayRunning: boolean | null;
    configOk: boolean | null;
    profilesCount: number | null;
  }> {
    const [gw, cfg, prof] = await Promise.all([
      this.runAllowlisted("gateway.status", actor),
      this.runAllowlisted("config.check", actor),
      this.runAllowlisted("profile.list", actor),
    ]);

    const available = gw.ok || cfg.ok || prof.ok;
    const gatewayRunning = gw.ok
      ? /running|active/i.test(gw.stdout) && !/not running|stopped|inactive/i.test(gw.stdout)
      : null;
    const configOk = cfg.ok ? true : available ? false : null;
    const profilesCount = prof.ok
      ? prof.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && !l.startsWith("Profiles") && !l.startsWith("---")).length
      : null;

    return {
      available,
      gatewayRunning,
      configOk,
      profilesCount,
    };
  }
}

