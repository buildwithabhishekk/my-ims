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

function formDelta(startIso: string, endIso: string | null): string | null {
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
    MITIGATING: null,
    RESOLVED: incident.resolvedAt,
    CLOSED: incident.closedAt,
  };

  const stageActors: Record<IncidentStatus, string | null> = {
    OPEN: "Alert System",
    ACKNOWLEDGED: incident.acknowledgedBy?.name ?? null,
    MITIGATING: incident.currentAssignee?.name ?? null,
    RESOLVED: incident.resolvedBy?.name ?? null,
    CLOSED: incident.closedBy?.name ?? null,
  };

  // {stageActors[stage.key] && <span className="text-[11px] text-gray-500">by {stageActors[stage.key]}</span>}

  return (
    <div className="rounded border bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        {STAGES.map((stage, idx) => {
          const isCompleted = idx < currentIdx;
          const isCurrent = idx === currentIdx;
          const ts = stageTimestamps[stage.key];

          const delta =
            stage.key !== "OPEN" ? formDelta(incident.createdAt, ts) : null;

          return (
            <div key={stage.key} className="flex flex-1 items-center">
              <div className="flex flex-col items-center text-center">
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                    isCompleted
                      ? "bg-green-600 text-white"
                      : isCurrent
                        ? "bg-blue-600 text-white ring-4 ring-blue-100"
                        : "bg-gray-200 text-gray-500"
                  }`}
                >
                  {isCompleted ? "✓" : idx + 1}
                </div>
                <span
                  className={`mt-1.5 text-xs font-medium ${
                    isCurrent ? "text-blue-700" : "text-gray-700"
                  }`}
                >
                  {stage.label}
                </span>
                <span className="text-gray-400 text-[11px]">
                  {ts
                    ? new Date(ts).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "-"}
                  {delta ? `${delta}` : ""}
                </span>
                {stageActors[stage.key] && (
                  <span className="text-[11px] text-gray-500">
                    by {stageActors[stage.key]}
                  </span>
                )}
              </div>

              {idx < STAGES.length - 1 && (
                <div
                  className={`mx-2 h-0.5 flex-1 ${
                    idx < currentIdx ? "bg-green-500" : "bg-gray-200"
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
