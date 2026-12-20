import { Code, ExternalLink, Radio } from "lucide-react";
import type { AlertSummary } from "../../features/incidents.types";
import { SeverityBadge } from "../ui/Primitives";

const IncidentAlertsCard = ({
  alerts,
  onInspectAlert,
}: {
  alerts: AlertSummary[];
  onInspectAlert: (alertId: string) => void;
}) => {
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            Associated Alerts ({alerts.length})
          </h3>
        </div>
        <span className="text-[11px] text-gray-400">
          Source status is independent of IMS lifecycle
        </span>
      </div>

      {alerts.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          No alerts attached.
        </p>
      ) : (
        <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      alert.sourceStatus === "FIRING"
                        ? "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300"
                        : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                    }`}
                  >
                    {alert.sourceStatus}
                  </span>
                  {alert.initialSeverity && (
                    <SeverityBadge severity={alert.initialSeverity} />
                  )}
                  <span className="truncate font-semibold text-gray-900 dark:text-gray-100">
                    {alert.name ?? "Unnamed Alert"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                  <span>Source: {alert.alertSource.name}</span>
                  <span>Env: {alert.environment}</span>
                  <span>
                    Started: {new Date(alert.startedAt).toLocaleString()}
                  </span>
                  {alert.endedAt && (
                    <span>
                      Ended: {new Date(alert.endedAt).toLocaleString()}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {alert.sourceUrl && (
                  <a
                    href={alert.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                  >
                    Source
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onInspectAlert(alert.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-gray-900 px-2.5 py-1 font-medium text-white hover:bg-gray-800 dark:bg-gray-800 dark:text-emerald-300 dark:hover:bg-gray-700"
                >
                  <Code className="h-3.5 w-3.5" />
                  Payload
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export default IncidentAlertsCard;
