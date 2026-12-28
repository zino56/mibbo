import { type CliActor, HermesCliManager } from "./cli-manager.js";
import { type HermesCapabilities, HermesGatewayClient } from "./gateway-client.js";

export interface HermesOverview {
  gateway: {
    ok: boolean;
    version: string | null;
    status: string | null;
    runtimeMode: string | null;
    toolExecution: string | null;
    splitRuntime: boolean | null;
    platforms: string[];
    capabilities: HermesCapabilities | null;
    counts: {
      models: number | null;
      skills: number | null;
      toolsets: number | null;
      sessions: number | null;
      jobs: number | null;
    };
  };
  cli: {
    available: boolean;
    gatewayRunning: boolean | null;
    configOk: boolean | null;
    profilesCount: number | null;
  };
}

export class HermesControlAdapter {
  readonly gateway: HermesGatewayClient;
  readonly cli: HermesCliManager;

  constructor(options: {
    gateway: HermesGatewayClient;
    cli?: HermesCliManager;
  }) {
    this.gateway = options.gateway;
    this.cli = options.cli ?? new HermesCliManager();
  }

  async getOverview(actor: CliActor, signal?: AbortSignal): Promise<HermesOverview> {
    const [health, detailed, capabilities, models, skills, toolsets, sessions, jobs, cliSummary] =
      await Promise.all([
        this.gateway.health(signal),
        this.gateway.healthDetailed(signal),
        this.gateway.capabilities(undefined, signal).catch(() => null),
        this.gateway.listModels(signal).catch(() => null),
        this.gateway.listSkills(undefined, signal).catch(() => null),
        this.gateway.listToolsets(undefined, signal).catch(() => null),
        this.gateway.listSessions(undefined, signal).catch(() => null),
        this.gateway.listJobs(undefined, signal).catch(() => null),
        this.cli.getReadOnlySummary(actor).catch(() => ({
          available: false,
          gatewayRunning: null,
          configOk: null,
          profilesCount: null,
        })),
      ]);

    const platforms = detailed.platforms
      ? Object.keys(detailed.platforms).filter((k) => /^[a-z0-9_-]+$/i.test(k))
      : [];

    return {
      gateway: {
        ok: health.ok,
        version: health.version ?? null,
        status: health.status ?? null,
        runtimeMode: capabilities?.runtimeMode ?? null,
        toolExecution: capabilities?.toolExecution ?? null,
        splitRuntime: capabilities?.splitRuntime ?? null,
        platforms,
        capabilities,
        counts: {
          models: models ? models.length : null,
          skills: skills ? skills.length : null,
          toolsets: toolsets ? toolsets.length : null,
          sessions: sessions ? sessions.length : null,
          jobs: jobs ? jobs.length : null,
        },
      },
      cli: cliSummary,
    };
  }
}

