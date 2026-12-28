import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants } from "@mibbo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, RefreshCw } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { ErrorNotice } from "../../components/ErrorNotice";
import { PageLoading } from "../../components/PageLoading";
import { WindowChrome } from "../../components/WindowChrome";
import { useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";

interface HermesOverviewResponse {
  gateway: {
    ok: boolean;
    version: string | null;
    status: string | null;
    runtimeMode: string | null;
    toolExecution: string | null;
    splitRuntime: boolean | null;
    platforms: string[];
    capabilities: Record<string, unknown> | null;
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

export function AdminHermesPage() {
  const { t } = useLingui();
  const me = useQuery(useSpaceQueries().me.queryOptions());
  const spaceId = me.data?.spaceId;

  const overview = useQuery({
    queryKey: ["admin", "hermes", "overview", spaceId],
    enabled: Boolean(me.data?.isAdmin && spaceId),
    queryFn: async (): Promise<HermesOverviewResponse> => {
      const res = await fetch("/api/admin/hermes/overview", {
        credentials: "include",
        headers: spaceId ? { "x-mibbo-tenant-id": spaceId } : {},
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as HermesOverviewResponse;
    },
  });

  if (me.isPending) return <PageLoading />;
  if (me.data && !me.data.isAdmin) return <Navigate to="/app" replace />;

  const data = overview.data;

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <WindowChrome />
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <Link
            to="/admin"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            aria-label={t`Back`}
          >
            <ChevronLeft className="rtl:rotate-180" />
          </Link>
          <h1 className="font-medium">
            <Trans>Hermes control plane</Trans>
          </h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={overview.isFetching}
          onClick={() => void overview.refetch()}
        >
          <RefreshCw className="mr-2 size-4" />
          <Trans>Refresh</Trans>
        </Button>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
          {overview.isPending ? (
            <PageLoading />
          ) : overview.isError ? (
            <ErrorNotice error={errorDetails(overview.error, t`Could not load Hermes status`)}>
              <Button variant="outline" size="sm" onClick={() => void overview.refetch()}>
                <Trans>Retry</Trans>
              </Button>
            </ErrorNotice>
          ) : data ? (
            <>
              <section className="rounded-lg border p-4 space-y-3">
                <h2 className="text-sm font-medium">
                  <Trans>Gateway</Trans>
                </h2>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">Status</dt>
                    <dd className="font-medium">{data.gateway.ok ? "Connected" : "Unreachable"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Version</dt>
                    <dd className="font-medium">{data.gateway.version ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Runtime mode</dt>
                    <dd className="font-medium">{data.gateway.runtimeMode ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Tool execution</dt>
                    <dd className="font-medium">{data.gateway.toolExecution ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Platforms</dt>
                    <dd className="font-medium">
                      {data.gateway.platforms.length > 0 ? data.gateway.platforms.join(", ") : "—"}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-lg border p-4 space-y-3">
                <h2 className="text-sm font-medium">
                  <Trans>Inventory</Trans>
                </h2>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
                  <div>
                    <dt className="text-muted-foreground">Models</dt>
                    <dd className="font-medium">{data.gateway.counts.models ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Skills</dt>
                    <dd className="font-medium">{data.gateway.counts.skills ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Toolsets</dt>
                    <dd className="font-medium">{data.gateway.counts.toolsets ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Sessions</dt>
                    <dd className="font-medium">{data.gateway.counts.sessions ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Cron jobs</dt>
                    <dd className="font-medium">{data.gateway.counts.jobs ?? "—"}</dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-lg border p-4 space-y-3">
                <h2 className="text-sm font-medium">
                  <Trans>CLI manager</Trans>
                </h2>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">CLI available</dt>
                    <dd className="font-medium">{data.cli.available ? "Yes" : "No"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Gateway service</dt>
                    <dd className="font-medium">
                      {data.cli.gatewayRunning === null
                        ? "—"
                        : data.cli.gatewayRunning
                          ? "Running"
                          : "Stopped"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Config check</dt>
                    <dd className="font-medium">
                      {data.cli.configOk === null ? "—" : data.cli.configOk ? "Valid" : "Invalid"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Profiles</dt>
                    <dd className="font-medium">{data.cli.profilesCount ?? "—"}</dd>
                  </div>
                </dl>
              </section>
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}

