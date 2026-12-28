import { useState } from "react";
import type {
  IncidentEventType,
  TimelineItem,
} from "../../features/incidents.types";
import { useIncidentTimeline } from "../../features/incidents.api";
import { ErrorBanner, PaginationBar } from "../ui/Primitives";

const LIMIT = 20;

function getEventBadgeStyle(eventType: IncidentEventType): string {
  if (eventType === "SEVERITY_AUTO_ESCALATED") {
    return "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300";
  }
  if (eventType.startsWith("ESCALATED_") || eventType === "SLA_WARNING") {
    return "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300";
  }
  if (eventType === "COMMENT_ADDED") {
    return "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300";
  }
  if (
    eventType === "RESOLVED" ||
    eventType === "CLOSED" ||
    eventType === "SOURCE_ALERT_RESOLVED"
  ) {
    return "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300";
  }
  if (eventType.startsWith("AI_") || eventType.startsWith("POSTMORTEM_")) {
    return "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300";
  }
  return "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300";
}

function formatEventLabel(eventType: IncidentEventType): string {
  return eventType.replaceAll("_", " ");
}

function formatDetailValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return String(val);
  }
  if (Array.isArray(val)) {
    return val
      .map((item) =>
        typeof item === "object" && item !== null && "name" in item
          ? String((item as { name: unknown }).name)
          : String(item),
      )
      .join(", ");
  }
  if (typeof val === "object" && "name" in val) {
    return String((val as { name: unknown }).name);
  }
  return JSON.stringify(val);
}

function renderEventDetails(item: TimelineItem) {
  const details = item.details ?? {};

  if (item.eventType === "COMMENT_ADDED") {
    const nested =
      typeof details.comment === "object" && details.comment !== null
        ? (details.comment as Record<string, unknown>)
        : details;
    const title = typeof nested.title === "string" ? nested.title : null;
    const body = typeof nested.body === "string" ? nested.body : null;
    if (!title && !body) return null;

    return (
      <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-800 dark:border-gray-800 dark:bg-gray-950/70 dark:text-gray-200">
        {title && (
          <p className="font-semibold text-gray-900 dark:text-gray-50">
            {title}
          </p>
        )}
        {body && <p className="mt-0.5 whitespace-pre-wrap text-xs leading-relaxed">{body}</p>}
      </div>
    );
  }

  if (item.eventType === "SEVERITY_AUTO_ESCALATED") {
    const from = typeof details.from === "string" ? details.from : null;
    const to = typeof details.to === "string" ? details.to : null;
    const alertId = typeof details.alertId === "string" ? details.alertId : null;
    const sourceId =
      typeof details.alertSourceId === "string" ? details.alertSourceId : null;
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-orange-800 dark:text-orange-300">
        {from && to && (
          <span className="font-mono font-bold">
            {from} → {to}
          </span>
        )}
        {alertId && (
          <span className="font-mono text-[11px] text-gray-500 dark:text-gray-400">
            Alert: {alertId}
          </span>
        )}
        {sourceId && (
          <span className="font-mono text-[11px] text-gray-500 dark:text-gray-400">
            Source: {sourceId}
          </span>
        )}
      </div>
    );
  }

  const entries = Object.entries(details).filter(
    ([, val]) => val !== null && val !== undefined && val !== "",
  );
  if (entries.length === 0) return null;

  return (
    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
      {entries.map(([key, val]) => (
        <span key={key}>
          <span className="font-medium text-gray-500 dark:text-gray-500">
            {key}:{" "}
          </span>
          <span className="text-gray-800 dark:text-gray-200">
            {formatDetailValue(val)}
          </span>
        </span>
      ))}
    </div>
  );
}

const IncidentActivityTimeline = ({
  incidentId,
  poll = true,
}: {
  incidentId: string;
  poll?: boolean;
}) => {
  const [offset, setOffset] = useState(0);
  const {
    data,
    isPending,
    isFetching,
    isPlaceholderData,
    isError,
    error,
    refetch,
  } = useIncidentTimeline(incidentId, LIMIT, offset, poll);

  if (isPending) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Loading activity timeline...
        </p>
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorBanner
        error={error}
        title="Failed to load activity timeline"
        onRetry={() => refetch()}
      />
    );
  }

  const events = data.data;

  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          Activity Timeline
        </h3>
        {isFetching && (
          <span className="text-xs text-emerald-600 dark:text-emerald-400">
            Syncing…
          </span>
        )}
      </div>

      {events.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          No timeline events recorded yet.
        </p>
      ) : (
        <ol
          className={`relative ml-2 space-y-5 border-l border-gray-200 pl-5 dark:border-gray-800 ${
            isPlaceholderData ? "opacity-60" : ""
          }`}
        >
          {events.map((item) => (
            <li key={item.id} className="relative">
              <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-white dark:ring-gray-900" />

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`rounded px-2 py-0.5 font-semibold ${getEventBadgeStyle(item.eventType)}`}
                >
                  {formatEventLabel(item.eventType)}
                </span>
                <span className="font-medium text-gray-800 dark:text-gray-200">
                  {item.actor ? item.actor.name : "System"}
                </span>
                <span className="font-mono text-[11px] text-gray-400 dark:text-gray-500">
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </div>

              {renderEventDetails(item)}
            </li>
          ))}
        </ol>
      )}

      <PaginationBar
        offset={offset}
        limit={LIMIT}
        itemCount={events.length}
        hasMore={data.pagination.hasMore}
        isPlaceholderData={isPlaceholderData}
        onPrev={() => setOffset((o) => Math.max(0, o - LIMIT))}
        onNext={() => setOffset((o) => o + LIMIT)}
      />
    </section>
  );
};

export default IncidentActivityTimeline;
