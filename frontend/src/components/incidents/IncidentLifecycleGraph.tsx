import { Check } from "lucide-react";
import type {
  IncidentDetailResponse,
  IncidentStatus,
} from "../../features/incidents.types";

const STAGES: { key: IncidentStatus; label: string }[] = [
  { key: "OPEN", label: "Open" },
  { key: "ACKNOWLEDGED", label: "Acknowledged" },
  { key: "MITIGATING", label: "Mitigating" },
  { key: "RESOLVED", label: "Resolved" },
  { key: "CLOSED", label: "Closed" },
];

function formatDelta(startIso: string, endIso: string | null): string | null {
  if (!endIso) return null;
  const mins = Math.max(
    0,
    Math.round(
      (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000,
    ),
  );
  if (mins < 60) return `+${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `+${hrs}h ${rem}m` : `+${hrs}h`;
}

const IncidentLifecycleGraph = ({
  incident,
}: {
  incident: IncidentDetailResponse;
}) => {
  const currentIdx = STAGES.findIndex((s) => s.key === incident.status);

  const stageTimestamps: Record<IncidentStatus, string | null> = {
    OPEN: incident.createdAt,
    ACKNOWLEDGED: incident.acknowledgedAt,
    MITIGATING: incident.severityConfirmedAt,
    RESOLVED: incident.resolvedAt,
    CLOSED: incident.closedAt,
  };

  const stageActors: Record<IncidentStatus, string | null> = {
    OPEN: "Alert Ingestion",
    ACKNOWLEDGED: incident.acknowledgedBy?.name ?? null,
    MITIGATING:
      incident.severityConfirmedBy?.name ??
      incident.currentAssignee?.name ??
      null,
    RESOLVED: incident.resolvedBy?.name ?? null,
    CLOSED: incident.closedBy?.name ?? null,
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-start justify-between gap-2 overflow-x-auto pb-1">
        {STAGES.map((stage, idx) => {
          const isCompleted = idx < currentIdx || incident.status === "CLOSED";
          const isCurrent = idx === currentIdx && incident.status !== "CLOSED";
          const ts = stageTimestamps[stage.key];
          const delta =
            stage.key !== "OPEN" ? formatDelta(incident.createdAt, ts) : null;

          return (
            <div key={stage.key} className="flex min-w-28 flex-1 items-center">
              <div className="flex flex-col items-center text-center">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all ${
                    isCompleted
                      ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-gray-950"
                      : isCurrent
                        ? "bg-amber-500 text-gray-950 ring-4 ring-amber-500/20"
                        : "bg-gray-200 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                  }`}
                >
                  {isCompleted ? <Check className="h-4 w-4" /> : idx + 1}
                </div>
                <span
                  className={`mt-1.5 text-xs font-semibold ${
                    isCurrent
                      ? "text-amber-700 dark:text-amber-400"
                      : isCompleted
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-gray-500 dark:text-gray-400"
                  }`}
                >
                  {stage.label}
                </span>
                <span className="font-mono text-[11px] text-gray-500 dark:text-gray-400">
                  {ts
                    ? new Date(ts).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "—"}
                  {delta ? ` (${delta})` : ""}
                </span>
                {stageActors[stage.key] && (
                  <span className="max-w-28 truncate text-[11px] text-gray-400 dark:text-gray-500">
                    {stageActors[stage.key]}
                  </span>
                )}
              </div>

              {idx < STAGES.length - 1 && (
                <div
                  className={`mx-2 mb-8 h-0.5 flex-1 rounded ${
                    idx < currentIdx
                      ? "bg-emerald-500"
                      : "bg-gray-200 dark:bg-gray-800"
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default IncidentLifecycleGraph;
