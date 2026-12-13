import { useState } from "react";
import type {
  IncidentEventType,
  TimelineItem,
} from "../../features/incidents.types";
import { useIncidentTimeline } from "../../features/incidents.api";

const LIMIT = 20;

function getEventBadgeStyle(eventType: IncidentEventType): string {
  if (eventType.startsWith("ESCALATED_") || eventType === "SLA_WARNING") {
    return "bg-red-100 text-red-800";
  }
  if (eventType === "COMMENT_ADDED") {
    return "bg-blue-100 text-blue-800";
  }
  if (
    eventType === "RESOLVED" ||
    eventType === "CLOSED" ||
    eventType === "SOURCE_ALERT_RESOLVED"
  ) {
    return "bg-green-100 text-green-800";
  }
  if (eventType.startsWith("AI_") || eventType.startsWith("POSTMORTEM_")) {
    return "bg-purple-100 text-purple-800";
  }
  return "bg-gray-100 text-gray-800";
}

function formatEventLabel(eventType: IncidentEventType): string {
  return eventType.replaceAll("_", " ");
}

function renderEventDetails(item: TimelineItem) {
  const details = item.details ?? {};

  // Special formatting for comments
  if (item.eventType === "COMMENT_ADDED") {
    const title = typeof details.title === "string" ? details.title : null;
    const body = typeof details.body === "string" ? details.body : null;
    return (
      <div className="mt-1.5 rounded bg-gray-50p-2.5 text-sm text-gray-800">
        {title && <p className="font-semibold text-gray-900">{title}</p>}
        {body && <p className="whitespace-pre-wrap">{body}</p>}
      </div>
    );
  }

  // Generic key-value rendering for the other 21 event types
  const entries = Object.entries(details).filter(
    ([, val]) => val !== null && val !== undefined && val !== "",
  );
  if (entries.length === 0) return null;

  return (
    <div className="mt-1 flex flex-wrap gap-z-4 gap-y-1 text-xs text-gray-600">
      {entries.map(([key, val]) => (
        <span key={key}>
          <span className="font-medium text-gray-500">{key}</span>
          {typeof val === "object" ? JSON.stringify(val) : String(val)}
        </span>
      ))}
    </div>
  );
}

const IncidentActivityTimeline = ({ incidentId }: { incidentId: string }) => {
  const [offset, setOffset] = useState(0);
  const {
    data,
    isPending,
    isFetching,
    isPlaceholderData,
    isError,
    error,
    refetch,
  } = useIncidentTimeline(incidentId, LIMIT, offset);

  if (isPending) {
    return (
      <p className="text-sm text-gray-500">Loading activity timeline...</p>
    );
  }

  if (isError) {
    return (
      <div className="flex items-center justify-between rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">
        <span>Failed to load timeline: {error.message}</span>
        <button
          type="button"
          onClick={() => refetch()}
          className="rounded bg-red-600 px-3 py-1 text-xs text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  const events = data.data;
  if (events.length === 0) {
    return (
      <p className="text-sm text-gray-500">No timeline events recorded yet.</p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-800">
          Activity Log ({offset + 1} - {offset + events.length})
        </h3>
        {isFetching && (
          <span className="text-xs text-gray-400">Syncing...</span>
        )}
      </div>

      <ol
        className={`relative border-l border-gray-200 pl-5 space-y-4 ${isPlaceholderData ? "opacity-60" : ""}`}
      >
        {events.map((item) => (
          <li key={item.id} className="relative">
            <span className="absolute -left-6.25 top-1.5 h-2.5 w-2.5 rounded-full bg-gray-400 ring-4 ring-white" />

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`rounded px-2 py-0.5 font-semibold ${getEventBadgeStyle(item.eventType)}`}
              >
                {formatEventLabel(item.eventType)}
              </span>
              <span className="font-medium text-gray-700">
                {item.actor ? item.actor.name : "System"}
              </span>
              <span className="text-gray-400">
                {new Date(item.createdAt).toLocaleString()}
              </span>
            </div>

            {renderEventDetails(item)}
          </li>
        ))}
      </ol>

      {/* Offset Pagination */}
      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={() => setOffset((o) => Math.max(0, o - LIMIT))}
          disabled={offset === 0}
          className="rounded border px-3 py-1.5 text-xs disabled:opacity-40 hover:bg-gray-50"
        >
          ← Previous
        </button>
        <button
          type="button"
          onClick={() => setOffset((o) => o + LIMIT)}
          disabled={isPlaceholderData || !data.pagination.hasMore}
          className="rounded border px-3 py-1.5 text-xs disabled:opacity-40 hover:bg-gray-50"
        >
          Next →
        </button>
      </div>
    </div>
  );
};

export default IncidentActivityTimeline;
