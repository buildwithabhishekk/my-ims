import { useState } from "react";
import { Link, useParams } from "react-router";
import {
  CircleCheck,
  FileText,
  MessageSquare,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useCurrentUser } from "../../../auth/auth.api";
import {
  canAcknowledge,
  canCommentOnIncident,
} from "../../../auth/permissions";
import {
  useIncidentDetail,
  useUpdateIncident,
} from "../../../features/incidents.api";
import AiTriageCard from "../../../components/incidents/AiTriageCard";
import IncidentActivityTimeline from "../../../components/incidents/IncidentActivityTimeline";
import IncidentAlertsCard from "../../../components/incidents/IncidentAlertsCard";
import IncidentLifecycleGraph from "../../../components/incidents/IncidentLifecycleGraph";
import SlaTimer from "../../../components/incidents/SlaTimer";
import InvestigationPanel from "../../../components/investigations/InvestigationPanel";
import {
  ErrorBanner,
  IncidentStatusBadge,
  SeverityBadge,
} from "../../../components/ui/Primitives";
import AddCommentModal from "../../../modals/incidents/AddCommentModal";
import AlertDetailModal from "../../../modals/incidents/AlertDetailModal";
import UpdateIncidentModal from "../../../modals/incidents/UpdateIncidentModal";

const IncidentDetailsPage = () => {
  const { incidentId } = useParams();
  const { data: currentUser } = useCurrentUser();
  const [openModal, setOpenModal] = useState<"action" | "comment" | null>(null);
  const [inspectAlertId, setInspectAlertId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "investigations">(
    "overview",
  );

  const {
    data: incident,
    isPending,
    isFetching,
    isPlaceholderData,
    isError,
    error,
    refetch,
  } = useIncidentDetail(incidentId);

  const quickUpdate = useUpdateIncident(incidentId ?? "");
  const showQuickAck =
    incident && canAcknowledge(currentUser, incident.status);
  const allowComment =
    incident && canCommentOnIncident(currentUser, incident.status);
  const hasPostmortem =
    incident?.status === "RESOLVED" || incident?.status === "CLOSED";

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to="/dashboard/incidents"
            className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
          >
            ← Back to Incidents
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            {incident && <SeverityBadge severity={incident.severity} />}
            {incident && <IncidentStatusBadge status={incident.status} />}
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              {incident?.title ?? "Incident Detail"}
            </h1>
            {isFetching && !isPending && (
              <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                Syncing…
              </span>
            )}
          </div>
          {incident && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Service:{" "}
              <strong className="text-gray-800 dark:text-gray-200">
                {incident.service.name}
              </strong>{" "}
              · Created {new Date(incident.createdAt).toLocaleString()}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showQuickAck && (
            <button
              type="button"
              disabled={quickUpdate.isPending}
              onClick={() => quickUpdate.mutate({ status: "ACKNOWLEDGED" })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
            >
              <CircleCheck className="h-3.5 w-3.5" />
              {quickUpdate.isPending ? "Acknowledging…" : "Acknowledge"}
            </button>
          )}

          {incident && incident.status !== "CLOSED" && (
            <button
              type="button"
              onClick={() => setOpenModal("action")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Actions
            </button>
          )}

          {allowComment && (
            <button
              type="button"
              onClick={() => setOpenModal("comment")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Comment
            </button>
          )}

          {incident && hasPostmortem && (
            <Link
              to={`/dashboard/incidents/${incident.id}/postmortem`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-gray-950"
            >
              <FileText className="h-3.5 w-3.5" />
              Postmortem
            </Link>
          )}

          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {quickUpdate.isError && (
        <ErrorBanner error={quickUpdate.error} title="Acknowledge failed" />
      )}

      {isPending ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900"
            />
          ))}
        </div>
      ) : isError ? (
        <ErrorBanner
          error={error}
          title="Failed to load incident details"
          onRetry={() => refetch()}
        />
      ) : (
        <div className={`space-y-6 ${isPlaceholderData ? "opacity-60" : ""}`}>
          <IncidentLifecycleGraph incident={incident} />
          <SlaTimer sla={incident.sla} />

          <div className="flex items-center gap-2 border-b border-gray-200 dark:border-gray-800">
            <button
              type="button"
              onClick={() => setActiveTab("overview")}
              className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
                activeTab === "overview"
                  ? "border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300"
                  : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
              }`}
            >
              Overview, Alerts &amp; Timeline
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("investigations")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
                activeTab === "investigations"
                  ? "border-amber-500 text-amber-700 dark:border-amber-400 dark:text-amber-300"
                  : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Investigations
            </button>
            <Link
              to={`/dashboard/incidents/${incident.id}/investigations`}
              className="ml-auto text-xs font-medium text-gray-500 hover:text-emerald-600 dark:text-gray-400 dark:hover:text-emerald-400"
            >
              Open full investigation page ↗
            </Link>
          </div>

          {activeTab === "overview" ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-8">
                <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Description
                    </h2>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-200">
                      {incident.description}
                    </p>
                  </div>

                  {incident.resolutionSummary && (
                    <div className="rounded-lg border border-emerald-300/70 bg-emerald-50/70 p-3.5 dark:border-emerald-500/30 dark:bg-emerald-950/30">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                        Resolution Summary
                      </h3>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-emerald-950 dark:text-emerald-100">
                        {incident.resolutionSummary}
                      </p>
                    </div>
                  )}

                  <dl className="grid grid-cols-2 gap-3 border-t border-gray-200 pt-4 text-xs sm:grid-cols-3 dark:border-gray-800">
                    {[
                      ["Current Assignee", incident.currentAssignee?.name ?? "Unassigned"],
                      ["Acknowledged By", incident.acknowledgedBy?.name ?? "—"],
                      ["Severity Confirmed By", incident.severityConfirmedBy?.name ?? "—"],
                      ["Resolved By", incident.resolvedBy?.name ?? "—"],
                      ["Closed By", incident.closedBy?.name ?? "—"],
                      ["Affected Service", incident.service.name],
                    ].map(([label, val]) => (
                      <div key={label}>
                        <dt className="text-[11px] text-gray-400">{label}</dt>
                        <dd className="mt-0.5 font-semibold text-gray-900 dark:text-gray-100">
                          {val}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>

                <IncidentAlertsCard
                  alerts={incident.alerts}
                  onInspectAlert={(aid) => setInspectAlertId(aid)}
                />

                {incidentId && (
                  <IncidentActivityTimeline
                    incidentId={incidentId}
                    poll={incident.status !== "CLOSED"}
                  />
                )}
              </div>

              <div className="space-y-6 lg:col-span-4">
                <AiTriageCard triage={incident.aiTriage} currentSeverity={incident.severity} />
              </div>
            </div>
          ) : (
            incidentId && <InvestigationPanel incidentId={incidentId} />
          )}
        </div>
      )}

      {openModal === "action" && incident && (
        <UpdateIncidentModal
          incident={incident}
          onClose={() => setOpenModal(null)}
        />
      )}
      {openModal === "comment" && incidentId && (
        <AddCommentModal
          incidentId={incidentId}
          onClose={() => setOpenModal(null)}
        />
      )}
      {inspectAlertId && incidentId && (
        <AlertDetailModal
          incidentId={incidentId}
          alertId={inspectAlertId}
          onClose={() => setInspectAlertId(null)}
        />
      )}
    </div>
  );
};

export default IncidentDetailsPage;
