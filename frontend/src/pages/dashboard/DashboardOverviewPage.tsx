import { Link } from "react-router";
import {
  ArrowRight,
  Clock,
  FileText,
  Server,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useCurrentUser } from "../../auth/auth.api";
import { hasAssignedTeam } from "../../auth/permissions";
import { useTeam } from "../../features/identity.api";
import { useIncidentsFeed } from "../../features/incidents.api";
import { useServices } from "../../features/services.api";
import {
  EmptyState,
  ErrorBanner,
  IncidentStatusBadge,
  NoTeamBanner,
  SeverityBadge,
  SlaStateBadge,
} from "../../components/ui/Primitives";

const DashboardOverviewPage = () => {
  const { data: user } = useCurrentUser();
  const teamAssigned = hasAssignedTeam(user);

  const teamQuery = useTeam(user?.teamId);
  const feedQuery = useIncidentsFeed({ limit: 50 }, teamAssigned);
  const servicesQuery = useServices(
    { limit: 10, teamId: user?.teamId },
    teamAssigned,
  );

  const incidents = feedQuery.data?.pages.flatMap((p) => p.data) ?? [];
  const activeIncidents = incidents.filter(
    (i) =>
      i.status === "OPEN" ||
      i.status === "ACKNOWLEDGED" ||
      i.status === "MITIGATING",
  );
  const criticalCount = activeIncidents.filter(
    (i) => i.severity === "P0" || i.severity === "P1",
  ).length;
  const slaAlertCount = activeIncidents.filter(
    (i) =>
      i.slaState.response === "WARNING" ||
      i.slaState.response === "BREACHED" ||
      i.slaState.resolution === "WARNING" ||
      i.slaState.resolution === "BREACHED",
  ).length;
  const awaitingPostmortem = incidents.filter(
    (i) => i.status === "RESOLVED",
  ).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
            Operations Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {teamQuery.data
              ? `Team ${teamQuery.data.name} live status & SLA posture`
              : "Live team incident queue, SLA telemetry, and service posture"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/dashboard/investigations"
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI Investigations
          </Link>
          <Link
            to="/dashboard/incidents"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
          >
            Live Feed
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {!teamAssigned ? (
        <NoTeamBanner />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                label: "Active Incidents",
                value: activeIncidents.length,
                hint: "OPEN / ACK / MITIGATING",
                Icon: TriangleAlert,
                accent: "text-emerald-600 dark:text-emerald-400",
              },
              {
                label: "Critical (P0 / P1)",
                value: criticalCount,
                hint: "Immediate operational impact",
                Icon: TriangleAlert,
                accent: "text-red-600 dark:text-red-400",
              },
              {
                label: "SLA Warning / Breach",
                value: slaAlertCount,
                hint: "≥80% elapsed or overdue",
                Icon: Clock,
                accent: "text-amber-600 dark:text-amber-400",
              },
              {
                label: "Awaiting Postmortem",
                value: awaitingPostmortem,
                hint: "RESOLVED pending review",
                Icon: FileText,
                accent: "text-emerald-600 dark:text-emerald-400",
              },
            ].map(({ label, value, hint, Icon, accent }) => (
              <div
                key={label}
                className="rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                    {label}
                  </span>
                  <Icon className={`h-4 w-4 ${accent}`} />
                </div>
                <div className="mt-2 font-mono text-2xl font-bold text-gray-900 dark:text-gray-50">
                  {feedQuery.isPending ? "—" : value}
                </div>
                <p className="mt-1 text-[11px] text-gray-400">{hint}</p>
              </div>
            ))}
          </div>

          {feedQuery.isError && (
            <ErrorBanner
              error={feedQuery.error}
              title="Failed to load incident feed"
              onRetry={() => feedQuery.refetch()}
            />
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs lg:col-span-2 dark:border-gray-800 dark:bg-gray-900">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  Priority Active Queue
                </h2>
                <Link
                  to="/dashboard/incidents"
                  className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  View all →
                </Link>
              </div>

              {feedQuery.isPending ? (
                <div className="space-y-2.5">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-16 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-800"
                    />
                  ))}
                </div>
              ) : activeIncidents.length === 0 ? (
                <EmptyState
                  title="All clear — no active incidents"
                  description="Your team currently has no OPEN, ACKNOWLEDGED, or MITIGATING incidents."
                />
              ) : (
                <div className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
                  {activeIncidents.slice(0, 6).map((inc) => (
                    <Link
                      key={inc.id}
                      to={`/dashboard/incidents/${inc.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={inc.severity} />
                          <IncidentStatusBadge status={inc.status} />
                          <span className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                            {inc.title}
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {inc.service.name} ·{" "}
                          {inc.currentAssignee?.name ?? "Unassigned"} ·{" "}
                          {new Date(inc.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <SlaStateBadge
                          state={inc.slaState.response}
                          label="Resp"
                        />
                        <SlaStateBadge
                          state={inc.slaState.resolution}
                          label="Res"
                        />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                    Team Services
                  </h2>
                </div>
                <Link
                  to="/dashboard/team"
                  className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  Details →
                </Link>
              </div>

              {servicesQuery.isPending ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-12 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-800"
                    />
                  ))}
                </div>
              ) : (servicesQuery.data?.data ?? []).length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  No services configured for your team yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {(servicesQuery.data?.data ?? []).map((svc) => (
                    <div
                      key={svc.id}
                      className="flex items-center justify-between rounded-lg border border-gray-200 p-3 text-xs dark:border-gray-800"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-gray-900 dark:text-gray-100">
                          {svc.name}
                        </p>
                        <p className="font-mono text-[10px] text-gray-500 dark:text-gray-400">
                          P0 {svc.P0ResponseSlaMinutes}m/{svc.P0ResolutionSlaMinutes}m
                        </p>
                      </div>
                      <SeverityBadge severity={svc.defaultSeverity} />
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};

export default DashboardOverviewPage;
