import { useState, type FormEvent } from "react";
import { useCurrentUser } from "../../auth/auth.api";
import {
  canAcknowledge,
  canChangeSeverity,
  canConfirmSeverity,
  canManageAssignment,
  canResolveIncident,
} from "../../auth/permissions";
import { useTeamUsers } from "../../features/identity.api";
import { useUpdateIncident } from "../../features/incidents.api";
import type {
  IncidentDetailResponse,
  Severity,
} from "../../features/incidents.types";
import { ErrorBanner, ModalShell } from "../../components/ui/Primitives";

const SEVERITIES: Severity[] = ["P0", "P1", "P2", "P3"];

type ActionTab =
  | "ACKNOWLEDGE"
  | "CONFIRM_SEVERITY"
  | "CHANGE_SEVERITY"
  | "ASSIGN"
  | "UNASSIGN"
  | "RESOLVE";

const UpdateIncidentModal = ({
  incident,
  onClose,
}: {
  incident: IncidentDetailResponse;
  onClose: () => void;
}) => {
  const { data: currentUser } = useCurrentUser();
  const updateIncident = useUpdateIncident(incident.id);
  const canAssign = canManageAssignment(currentUser, incident.status);

  const teamUsersQuery = useTeamUsers(
    currentUser?.teamId,
    { status: "ACTIVE", limit: 50 },
    canAssign,
  );

  const availableActions: { id: ActionTab; label: string }[] = [
    ...(canAcknowledge(currentUser, incident.status)
      ? [{ id: "ACKNOWLEDGE" as const, label: "Acknowledge" }]
      : []),
    ...(canConfirmSeverity(currentUser, incident.status)
      ? [{ id: "CONFIRM_SEVERITY" as const, label: "Confirm Severity" }]
      : []),
    ...(canChangeSeverity(currentUser, incident.status)
      ? [{ id: "CHANGE_SEVERITY" as const, label: "Change Severity" }]
      : []),
    ...(canAssign ? [{ id: "ASSIGN" as const, label: "Assign" }] : []),
    ...(canAssign && (incident.currentAssignee || incident.status !== "OPEN")
      ? [{ id: "UNASSIGN" as const, label: "Unassign & Reopen" }]
      : []),
    ...(canResolveIncident(
      currentUser,
      incident.status,
      incident.currentAssignee?.id ?? null,
    )
      ? [{ id: "RESOLVE" as const, label: "Resolve" }]
      : []),
  ];

  const [action, setAction] = useState<ActionTab>(
    availableActions[0]?.id ?? "CHANGE_SEVERITY",
  );
  const [severity, setSeverity] = useState<Severity>(
    incident.aiTriage.suggestedSeverity ?? incident.severity,
  );
  const [assigneeId, setAssigneeId] = useState<string>(
    incident.currentAssignee?.id ?? "",
  );
  const [resolutionSummary, setResolutionSummary] = useState<string>(
    incident.resolutionSummary ?? "",
  );
  const [serviceConfirmedWorking, setServiceConfirmedWorking] = useState(false);

  const eligibleMembers = (teamUsersQuery.data?.data ?? []).filter(
    (u) => u.role === "ENGINEER" || u.role === "TEAM_LEAD",
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (updateIncident.isPending) return;

    if (action === "ACKNOWLEDGE") {
      updateIncident.mutate(
        { status: "ACKNOWLEDGED" },
        { onSuccess: onClose },
      );
      return;
    }
    if (action === "CONFIRM_SEVERITY") {
      updateIncident.mutate(
        { status: "MITIGATING", severity },
        { onSuccess: onClose },
      );
      return;
    }
    if (action === "CHANGE_SEVERITY") {
      updateIncident.mutate({ severity }, { onSuccess: onClose });
      return;
    }
    if (action === "ASSIGN") {
      if (!assigneeId) return;
      updateIncident.mutate(
        { currentAssignee: assigneeId },
        { onSuccess: onClose },
      );
      return;
    }
    if (action === "UNASSIGN") {
      updateIncident.mutate(
        { currentAssignee: null, status: "OPEN" },
        { onSuccess: onClose },
      );
      return;
    }
    if (action === "RESOLVE") {
      if (!resolutionSummary.trim() || !serviceConfirmedWorking) return;
      updateIncident.mutate(
        {
          status: "RESOLVED",
          resolutionSummary: resolutionSummary.trim(),
          serviceConfirmedWorking: true,
        },
        { onSuccess: onClose },
      );
    }
  };

  return (
    <ModalShell
      title="Incident Action"
      subtitle="One atomic lifecycle or ownership action per request (API.md §8.3)."
      onClose={onClose}
    >
      {availableActions.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          No lifecycle updates are available for your role in the{" "}
          <strong>{incident.status}</strong> state.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {availableActions.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  updateIncident.reset();
                  setAction(tab.id);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  action === tab.id
                    ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-gray-950"
                    : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {action === "ACKNOWLEDGE" && (
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs text-gray-700 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-300">
              Moves incident from <strong>OPEN</strong> to{" "}
              <strong>ACKNOWLEDGED</strong> and stops the Response SLA clock. If
              unassigned, you will be auto-assigned.
            </div>
          )}

          {(action === "CONFIRM_SEVERITY" || action === "CHANGE_SEVERITY") && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Select Severity (Escalation Chain Members)
              </label>
              <div className="grid grid-cols-4 gap-2">
                {SEVERITIES.map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverity(sev)}
                    className={`rounded-lg border py-2 text-xs font-bold transition-colors ${
                      severity === sev
                        ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-gray-950"
                        : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
              {incident.aiTriage.suggestedSeverity && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  AI Triage suggested{" "}
                  <strong>{incident.aiTriage.suggestedSeverity}</strong>{" "}
                  (advisory).
                </p>
              )}
              {action === "CONFIRM_SEVERITY" && (
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Confirming severity transitions the incident to{" "}
                  <strong>MITIGATING</strong> and applies the selected
                  severity&apos;s SLA thresholds without resetting the clock.
                </p>
              )}
            </div>
          )}

          {action === "ASSIGN" && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Assign Responder (Active Engineers &amp; Team Leads)
              </label>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                required
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
              >
                <option value="">Select a team member…</option>
                {eligibleMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name} ({member.role})
                  </option>
                ))}
              </select>
              {teamUsersQuery.isPending && (
                <p className="text-[11px] text-gray-400">
                  Loading team members…
                </p>
              )}
            </div>
          )}

          {action === "UNASSIGN" && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-200">
              Clears the current assignee and acknowledgement actor, returning
              this incident to <strong>OPEN</strong>.
            </div>
          )}

          {action === "RESOLVE" && (
            <div className="space-y-3 rounded-xl border border-amber-300/70 bg-amber-50/70 p-4 dark:border-amber-500/30 dark:bg-amber-950/25">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-800 dark:text-gray-200">
                  Resolution Summary *
                </label>
                <textarea
                  rows={4}
                  required
                  value={resolutionSummary}
                  onChange={(e) => setResolutionSummary(e.target.value)}
                  placeholder="Describe root cause mitigation and how service health was restored..."
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-gray-800 dark:text-gray-200">
                <input
                  type="checkbox"
                  checked={serviceConfirmedWorking}
                  onChange={(e) => setServiceConfirmedWorking(e.target.checked)}
                  className="mt-0.5 accent-emerald-600"
                />
                <span>
                  I confirm the affected service is verified working (triggers
                  async AI postmortem generation).
                </span>
              </label>
            </div>
          )}

          {updateIncident.isError && (
            <ErrorBanner error={updateIncident.error} title="Action rejected" />
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                updateIncident.isPending ||
                (action === "ASSIGN" && !assigneeId) ||
                (action === "RESOLVE" &&
                  (!resolutionSummary.trim() || !serviceConfirmedWorking))
              }
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
            >
              {updateIncident.isPending ? "Applying…" : "Confirm Action"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
};

export default UpdateIncidentModal;
