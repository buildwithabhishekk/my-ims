import { Link, useSearchParams } from "react-router";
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

const STATUSES: IncidentStatus[] = [
  "OPEN",
  "ACKNOWLEDGED",
  "MITIGATING",
  "RESOLVED",
  "CLOSED",
];
const SEVERITIES: Severity[] = ["P0", "P1", "P2", "P3"];

const IncidentsPage = () => {
  // 1. Read filters directly from url - useSearchParams()
  const [searchParams, setSearchParams] = useSearchParams();

  const rawLimit = searchParams.get("limit");
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
  const rawOrderBy = searchParams.get("orderBy");
  const rawSort = searchParams.get("sort");

  // Multi-value arrays (used to highlight active toggle chips)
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
    filters.status || filters.severity || filters.orderBy || filters.sort,
  );

  // 2. Create one filter-updater helper (TanStack query auto-refetches & resets cursor)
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

  // 3. Call IncidentFeed snd flatten the pages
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
  } = useIncidentsFeed(filters);

  const incidents = data?.pages.flatMap((page) => page.data) ?? [];

  // 7. Run a 3-minute smoke test

  return (
    <div className="mx-auto max-w-5xl p-6 space-y-6">
      {/* 4. Render the top filter bar and sync indicator */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">Incidents</h1>
          {isFetching && !isPending && (
            <span className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
              Syncing...
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => refetch}
          className="rounded border px-3 py-1.6 text-sm hover:bg-gray-50"
        >
          Refresh
        </button>
      </div>

      {/* Multi-value chips + Single-value sort dropdowns */}
      <div className="space-y-3 rounded border bg-gray-50 p-4">
        {/* Status multi-select */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-xs font-semibold text-gray-600">
            Status:
          </span>
          {STATUSES.map((s) => {
            const active = selectedStatuses.includes(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => toggleMultiFilter("status", s)}
                className={`rounded border px-2.5 py-1 text-xs font-medium ${active ? "border-blue-600 bg-blue-600 text-white" : "bg-white text-gray-700 hover:bg-gray-100 "}`}
              >
                {s}
              </button>
            );
          })}
        </div>

        {/* Severity multi-select */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-xs font-semibold text-gray-600">
            Severity:
          </span>
          {SEVERITIES.map((sev) => {
            const active = selectedSeverities.includes(sev);
            return (
              <button
                key={sev}
                type="button"
                onClick={() => toggleMultiFilter("severity", sev)}
                className={`rounded border px-2.5 py-1 text-xs font-medium ${active ? "border-red-600 bg-red-600 text-white" : "bg-white text-gray-700 hover:bg-gray-100 "}`}
              >
                {sev}
              </button>
            );
          })}
        </div>

        {/* Sort controls + Clear */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <select
            value={searchParams.get("orderBy") ?? ""}
            onChange={(e) => updateFilter("orderBy", e.target.value)}
            className="rounded border bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Sort By (Default: Severity)</option>
            <option value="severity">Severity</option>
            <option value="createdAt">Created At</option>
            <option value="status">Status</option>
            <option value="title">Title</option>
          </select>
          <select
            value={searchParams.get("sort") ?? ""}
            onChange={(e) => updateFilter("sort", e.target.value)}
            className="rounded border bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Order (Default: Asc)</option>
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="ml-auto text-xs font-medium text-blue-600 hover:underline"
            >
              Clear all filters
            </button>
          )}
        </div>
      </div>

      {/* 5. Handle all 4 UI states cleanly: isLoading, isError, Empty, Data */}
      {isPending ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-20 animate-pulse rounded border bg-gray-100"
            />
          ))}
        </div>
      ) : isError ? (
        <div className="flex items-center justify-between rounded border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          <span>Failed to load incidents: {error.message}</span>
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white"
          >
            Retry
          </button>
        </div>
      ) : incidents.length === 0 ? (
        <div className="rounded border p-8 text-center text-sm text-gray-500">
          {hasActiveFilters ? (
            <div className="space-y-2">
              <p>No incidents match the selected filters.</p>
              <button
                type="button"
                onClick={clearFilters}
                className="text-blue-600 hover:underline"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <p> No incidents yet</p>
          )}
        </div>
      ) : (
        /* 6. Render each row and wire the "Load More" button */
        <div className={`space-y-3 ${isPlaceholderData ? "opacity-60" : ""}`}>
          {incidents.map((incident) => (
            <Link
              key={incident.id}
              to={`/incidents/${incident.id}`}
              className="block rounded border p-4 hover:bg-gray-50"
            >
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-gray-200 px-2 py-0.5 text-xs font-semibold">
                      {incident.severity}
                    </span>
                    <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">
                      {incident.status}
                    </span>
                    <h2 className="font-semibold text-gray-900">
                      {incident.title}
                    </h2>
                  </div>
                  <p className="text-xs text-gray-500">
                    Service: {incident.service.name} · Assignee:{" "}
                    {incident.currentAssignee?.name ?? "Unassigned"} · Created:{" "}
                    {new Date(incident.createdAt).toLocaleDateString()}
                  </p>
                </div>

                <div className="shrink-0 text-right text-xs text-gray-600">
                  <div>Response SLA: {incident.slaState.response}</div>
                  <div>Resolution SLA: {incident.slaState.resolution}</div>
                </div>
              </div>
            </Link>
          ))}

          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={() => fetchNextPage()}
              disabled={!hasNextPage || isFetchingNextPage}
              className="rounded border px-4 py-2 text-sm disabled:opacity-50 hover:bg-gray-50"
            >
              {isFetchingNextPage
                ? "Loading more..."
                : hasNextPage
                  ? "Load More"
                  : "No more incidents"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default IncidentsPage;
