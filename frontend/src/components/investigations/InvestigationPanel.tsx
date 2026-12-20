import { useState } from "react";
import { CircleAlert, Clock, RefreshCw, Sparkles } from "lucide-react";
import {
  useInvestigationDetail,
  useInvestigations,
  useRequestInvestigation,
  type InvestigationStatus,
} from "../../features/investigations.api";
import { EmptyState, ErrorBanner, PaginationBar } from "../ui/Primitives";
import InvestigationBriefView from "./InvestigationBriefView";

const STATUS_PILLS: Record<InvestigationStatus, string> = {
  REQUESTED:
    "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  RUNNING: "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300",
  COMPLETED:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300",
  FAILED: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300",
};

const LIMIT = 10;

const InvestigationPanel = ({ incidentId }: { incidentId: string }) => {
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reusedNotice, setReusedNotice] = useState<string | null>(null);

  const listQuery = useInvestigations(incidentId, LIMIT, offset, "desc");
  const requestMutation = useRequestInvestigation(incidentId);

  const items = listQuery.data?.data ?? [];
  const activeId = selectedId ?? items[0]?.id;

  const detailQuery = useInvestigationDetail(incidentId, activeId);

  const handleRequestNew = () => {
    setReusedNotice(null);
    const idempotencyKey =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? `inv-${crypto.randomUUID()}`
        : `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    requestMutation.mutate(idempotencyKey, {
      onSuccess: ({ investigation, reusedOrReplayed }) => {
        setSelectedId(investigation.id);
        setOffset(0);
        if (reusedOrReplayed) {
          setReusedNotice(
            "An existing or active investigation brief was returned (coalesced/reused by the server).",
          );
        }
      },
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              AI Investigation Briefs
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Retrieves team-authorized knowledge (runbooks, SOPs, postmortems,
            past incidents &amp; alert history). Rate limited to 3 requests/min
            per user.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              listQuery.refetch();
              if (activeId) detailQuery.refetch();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleRequestNew}
            disabled={requestMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {requestMutation.isPending
              ? "Requesting…"
              : "Request Investigation"}
          </button>
        </div>
      </div>

      {reusedNotice && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-200">
          {reusedNotice}
        </div>
      )}

      {requestMutation.isError && (
        <ErrorBanner
          error={requestMutation.error}
          title="Could not start AI investigation"
        />
      )}

      {listQuery.isError && (
        <ErrorBanner
          error={listQuery.error}
          title="Failed to load investigations"
          onRetry={() => listQuery.refetch()}
        />
      )}

      {listQuery.isPending ? (
        <div className="h-36 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No AI investigations yet"
          description="Request an evidence-grounded advisory brief to synthesize relevant runbooks, SOPs, reviewed postmortems, and past alert history for this incident."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4 shadow-xs xl:col-span-4 dark:border-gray-800 dark:bg-gray-900">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Runs ({items.length})
            </h4>
            <div className="space-y-2">
              {items.map((item) => {
                const isSelected = item.id === activeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-500/10"
                        : "border-gray-200 bg-gray-50/50 hover:bg-gray-100/70 dark:border-gray-800 dark:bg-gray-950/50 dark:hover:bg-gray-800/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${STATUS_PILLS[item.status]}`}
                      >
                        {item.status}
                      </span>
                      <span className="font-mono text-[10px] text-gray-400">
                        {item.id.slice(0, 8)}
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs font-medium text-gray-800 dark:text-gray-200">
                      Requested by {item.requestedBy.name}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-gray-500 dark:text-gray-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </div>
                  </button>
                );
              })}
            </div>

            {listQuery.data && (
              <PaginationBar
                offset={offset}
                limit={LIMIT}
                itemCount={items.length}
                hasMore={listQuery.data.pagination.hasMore}
                isPlaceholderData={listQuery.isPlaceholderData}
                onPrev={() => setOffset((o) => Math.max(0, o - LIMIT))}
                onNext={() => setOffset((o) => o + LIMIT)}
              />
            )}
          </div>

          <div className="xl:col-span-8">
            {detailQuery.isPending ? (
              <div className="h-64 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
            ) : detailQuery.isError ? (
              <ErrorBanner
                error={detailQuery.error}
                title="Failed to load investigation brief"
                onRetry={() => detailQuery.refetch()}
              />
            ) : detailQuery.data.status === "REQUESTED" ||
              detailQuery.data.status === "RUNNING" ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-gray-200 bg-white p-10 text-center dark:border-gray-800 dark:bg-gray-900">
                <Clock className="mb-3 h-8 w-8 animate-spin text-emerald-500" />
                <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  Investigation {detailQuery.data.status}…
                </h4>
                <p className="mt-1 max-w-md text-xs text-gray-500 dark:text-gray-400">
                  The background worker is retrieving authorized knowledge and
                  validating citations. This panel refreshes automatically every
                  3 seconds.
                </p>
              </div>
            ) : detailQuery.data.status === "FAILED" ? (
              <div className="rounded-xl border border-red-300 bg-red-50 p-6 dark:border-red-500/35 dark:bg-red-950/30">
                <div className="flex items-start gap-3">
                  <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold text-red-900 dark:text-red-200">
                      Investigation Failed (
                      {detailQuery.data.failureReason ?? "AI_UNAVAILABLE"})
                    </h4>
                    <p className="text-xs text-red-800/90 dark:text-red-300/90">
                      Failed investigations are terminal for that idempotency
                      key. Click <strong>Request Investigation</strong> above to
                      issue a fresh request with a new key, or continue manual
                      triage.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <InvestigationBriefView investigation={detailQuery.data} />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default InvestigationPanel;
