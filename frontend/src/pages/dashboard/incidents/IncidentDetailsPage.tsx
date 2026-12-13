import { Link, useParams } from "react-router";
import { useState } from "react";
import { useIncidentDetail } from "../../../features/incidents.api";
import UpdateIncidentModal from "../../../modals/incidents/UpdateIncidentModal";
import AddCommentModal from "../../../modals/incidents/AddCommentModal";
import IncidentLifecycleGraph from "../../../components/incidents/IncidentLifecycleGraph";
import IncidentActivityTimeline from "../../../components/incidents/IncidentActivityTimeline";
import SlaTimer from "../../../components/incidents/SlaTimer";

const IncidentDetails = () => {
  const { incidentId } = useParams();
  const [openModal, setOpenModal] = useState<"edit" | "comment" | null>(null);

  const {
    data,
    isPending,
    isFetching,
    isPlaceholderData,
    isError,
    error,
    refetch,
  } = useIncidentDetail(incidentId);

  const incident = data;

  return (
    <div className="mx-auto max-w-5xl p-6 space-y-6">
      {incident && <IncidentLifecycleGraph incident={incident} />}
      {incident?.sla && <SlaTimer sla={incident.sla}/>}

      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            to="/dashboard/incidents"
            className="text-xs text-blue-600 hover:underline"
          >
            ← Back to Incidents
          </Link>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-bold">
              {incident?.title ?? "Incident Detail"}
            </h1>
            {isFetching && !isPending && (
              <span className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                Syncing...
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpenModal("comment")}
            disabled={!incident}
            className="rounded border px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50"
          >
            Add Comment
          </button>
          <button
            type="button"
            onClick={() => setOpenModal("edit")}
            disabled={!incident}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded border px-3 py-1.5 text-sm hover:bg-gray-50"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Handling all  UI states: isLoading, isError*/}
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
          <span>Failed to load incident details: {error.message}</span>
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className={`space-y-3 ${isPlaceholderData ? "opacity-60" : ""}`}>
          <div className="flex flex-col justify-center items-baseline">
            <div className="flex items-center justify-between gap-4">
              <span>Description: </span>
              <p>{incident?.description}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>CurrentAssignee: </span>
              <p>{incident?.currentAssignee?.name}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Status: </span>
              <p>{incident?.status}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Severity: </span>
              <p>{incident?.severity}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Severity Confirmed at: </span>
              <p>{incident?.severityConfirmedAt}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Severity Confirmed By: </span>
              <p>{incident?.severityConfirmedBy?.name}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Affected Service: </span>
              <p>{incident?.service.name}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Acknowledged By: </span>
              <p>{incident?.acknowledgedBy?.name}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Acknowledged at: </span>
              <p>{incident?.acknowledgedAt}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Resolved By: </span>
              <p>{incident?.resolvedBy?.name}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Resolution Summary: </span>
              <p>{incident?.resolutionSummary}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span>Closed By: </span>
              <p>{incident?.closedBy?.name}</p>
            </div>
          </div>
        </div>
      )}

      {incidentId && <IncidentActivityTimeline incidentId={incidentId} />}
      {openModal === "edit" && incident && (
        <UpdateIncidentModal
          incident={incident}
          teamMembers={[]}
          onClose={() => setOpenModal(null)}
        />
      )}
      {openModal === "comment" && incidentId && (
        <AddCommentModal
          incidentId={incidentId}
          onClose={() => setOpenModal(null)}
        />
      )}
    </div>
  );
};

export default IncidentDetails;
