import { Link, useSearchParams } from "react-router";
import { RefreshCw } from "lucide-react";
import { useCurrentUser } from "../../../auth/auth.api";
import { hasAssignedTeam } from "../../../auth/permissions";
import {
  useIncidentsFeed,
  type IncidentFeedFilters,
} from "../../../features/incidents.api";
import {
  ORDER_BY_VALUES,
  type IncidentOrderBy,
  type IncidentStatus,
  type Severity,
  type SortOrder,
} from "../../../features/incidents.types";
import { useServices } from "../../../features/services.api";
import {
  EmptyState,
  ErrorBanner,
  IncidentStatusBadge,
  NoTeamBanner,
  SeverityBadge,
  SlaStateBadge,
} from "../../../components/ui/Primitives";

const STATUSES: IncidentStatus[] = [
  "OPEN",
  "ACKNOWLEDGED",
  "MITIGATING",
  "RESOLVED",
  "CLOSED",
];
const SEVERITIES: Severity[] = ["P0", "P1", "P2", "P3"];

const IncidentsPage = () => {
  const { data: user } = useCurrentUser();
  const teamAssigned = hasAssignedTeam(user);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawLimit = searchParams.get("limit");
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
  const rawOrderBy = searchParams.get("orderBy");
  const rawSort = searchParams.get("sort");

  const selectedStatuses =
    searchParams.get("status")?.split(",").filter(Boolean) ?? [];
  const selectedSeverities =
    searchParams.get("severity")?.split(",").filter(Boolean) ?? [];

  const filters: IncidentFeedFilters = {
    limit: parsedLimit && !Number.isNaN(parsedLimit) ? parsedLimit : undefined,
    status:
      selectedStatuses.length > 0 ? selectedStatuses.join(",") : undefined,
    severity:
      selectedSeverities.length > 0 ? selectedSeverities.join(",") : undefined,
    serviceId: searchParams.get("serviceId") || undefined,
    assigneeId: searchParams.get("assigneeId") || undefined,
    orderBy: ORDER_BY_VALUES.includes(rawOrderBy as IncidentOrderBy)
      ? (rawOrderBy as IncidentOrderBy)
      : undefined,
    sort:
      rawSort === "asc" || rawSort === "desc"
        ? (rawSort as SortOrder)
        : undefined,
  };

  const hasActiveFilters = Boolean(
    filters.status ||
      filters.severity ||
      filters.serviceId ||
      filters.orderBy ||
      filters.sort,
  );

  function updateFilter(key: keyof IncidentFeedFilters, value: string) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  }

  function toggleMultiFilter(key: "status" | "severity", value: string) {
    const next = new URLSearchParams(searchParams);
    const current = next.get(key)?.split(",").filter(Boolean) ?? [];
    const updated = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];

    if (updated.length > 0) next.set(key, updated.join(","));
    else next.delete(key);
    setSearchParams(next);
  }

  function clearFilters() {
    setSearchParams({});
  }

  const servicesQuery = useServices(
    { limit: 50, teamId: user?.teamId },
    teamAssigned,
  );

  const {
    data,
    isPending,
    isFetching,
    isPlaceholderData,
    isError,
    error,
    refetch,
    fetchNextPage,
    isFetchingNextPage,
    hasNextPage,
  } = useIncidentsFeed(filters, teamAssigned);

  const incidents = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
            Team Incidents
          </h1>
          {isFetching && !isPending && (
            <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
              Syncing…
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={!teamAssigned}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {!teamAssigned ? (
        <NoTeamBanner />
      ) : (
        <>
          <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-16 text-xs font-semibold text-gray-500 dark:text-gray-400">
                Status
              </span>
              {STATUSES.map((s) => {
                const active = selectedStatuses.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleMultiFilter("status", s)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-gray-950"
                        : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300 dark:hover:bg-gray-800"
                    }`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="w-16 text-xs font-semibold text-gray-500 dark:text-gray-400">
                Severity
              </span>
              {SEVERITIES.map((sev) => {
                const active = selectedSeverities.includes(sev);
                return (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => toggleMultiFilter("severity", sev)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? "border-amber-600 bg-amber-600 text-white dark:border-amber-500 dark:bg-amber-500 dark:text-gray-950"
                        : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300 dark:hover:bg-gray-800"
                    }`}
                  >
                    {sev}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <select
                value={searchParams.get("serviceId") ?? ""}
                onChange={(e) => updateFilter("serviceId", e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
              >
                <option value="">All Services</option>
                {(servicesQuery.data?.data ?? []).map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name}
                  </option>
                ))}
              </select>

              <select
                value={searchParams.get("orderBy") ?? ""}
                onChange={(e) => updateFilter("orderBy", e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
              >
                <option value="">Sort By (Default: Severity)</option>
                <option value="severity">Severity</option>
                <option value="createdAt">Created At (Stable Cursor)</option>
                <option value="status">Status</option>
                <option value="title">Title</option>
              </select>

              <select
                value={searchParams.get("sort") ?? ""}
                onChange={(e) => updateFilter("sort", e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
              >
                <option value="">Order (Default: Asc)</option>
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="ml-auto text-xs font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {isPending ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-20 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900"
                />
              ))}
            </div>
          ) : isError ? (
            <ErrorBanner
              error={error}
              title="Failed to load incidents"
              onRetry={() => refetch()}
            />
          ) : incidents.length === 0 ? (
            <EmptyState
              title={
                hasActiveFilters
                  ? "No incidents match your filters"
                  : "No incidents recorded yet"
              }
              description={
                hasActiveFilters
                  ? "Try clearing one or more status, severity, or service filters."
                  : "New incidents appear here automatically when authenticated webhook alerts arrive."
              }
              action={
                hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Reset Filters
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className={`space-y-3 ${isPlaceholderData ? "opacity-60" : ""}`}>
              {incidents.map((incident) => (
                <Link
                  key={incident.id}
                  to={`/dashboard/incidents/${incident.id}`}
                  className="block rounded-xl border border-gray-200 bg-white p-4 shadow-xs transition-all hover:border-emerald-500/50 hover:shadow-sm dark:border-gray-800 dark:bg-gray-900 dark:hover:border-emerald-500/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={incident.severity} />
                        <IncidentStatusBadge status={incident.status} />
                        <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-gray-50">
                          {incident.title}
                        </h2>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Service:{" "}
                        <span className="font-medium text-gray-700 dark:text-gray-300">
                          {incident.service.name}
                        </span>{" "}
                        · Assignee:{" "}
                        <span className="font-medium text-gray-700 dark:text-gray-300">
                          {incident.currentAssignee?.name ?? "Unassigned"}
                        </span>{" "}
                        · Created: {new Date(incident.createdAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <SlaStateBadge
                        state={incident.slaState.response}
                        label="Response"
                      />
                      <SlaStateBadge
                        state={incident.slaState.resolution}
                        label="Resolution"
                      />
                    </div>
                  </div>
                </Link>
              ))}

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => fetchNextPage()}
                  disabled={!hasNextPage || isFetchingNextPage}
                  className="rounded-xl border border-gray-300 bg-white px-5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  {isFetchingNextPage
                    ? "Loading more…"
                    : hasNextPage
                      ? "Load More Incidents"
                      : "End of incident feed"}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default IncidentsPage;
