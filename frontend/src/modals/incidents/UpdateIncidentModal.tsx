import { useUpdateIncident } from "../../features/incidents.api";
import type {
  IncidentDetailResponse,
  IncidentUpdateStatus,
  Severity,
  UserSummary,
} from "../../features/incidents.types";
import { useCurrentUser } from "../../auth/auth.api";
import { useForm } from "react-hook-form";

const SEVERITIES: Severity[] = ["P0", "P1", "P2", "P3"];

interface EditIncidentFormValues {
  status: string;
  severity: Severity;
  currentAssignee: string;
  resolutionSummary: string;
  serviceConfirmedWorking: boolean;
}

function getAllowedStatuses(
  currentStatus: IncidentDetailResponse["status"],
  isLeadOrAdmin: boolean,
): IncidentUpdateStatus[] {
  if (currentStatus === "CLOSED") return [];
  if (currentStatus === "RESOLVED") {
    return isLeadOrAdmin ? ["RESOLVED", "OPEN"] : ["RESOLVED"];
  }

  const base: IncidentUpdateStatus[] = [
    "OPEN",
    "ACKNOWLEDGED",
    "MITIGATING",
    "RESOLVED",
  ];
  // REGULAR ENGINEERS CANNOT REVERT AN ACTIVE INCIDENT BACK TO "OPEN"
  return isLeadOrAdmin || currentStatus === "OPEN"
    ? base
    : base.filter((s) => s !== "OPEN");
}

const UpdateIncidentModal = ({
  incident,
  teamMembers = [],
  onClose,
}: {
  incident: IncidentDetailResponse;
  teamMembers?: UserSummary[];
  onClose: () => void;
}) => {
  const { data: currentUser } = useCurrentUser();
  const updateIncident = useUpdateIncident(incident.id);

  const isLeadOrAdmin =
    currentUser?.role === "TEAM_LEAD" || currentUser?.role === "ADMIN";
  const allowedStatuses = getAllowedStatuses(incident.status, isLeadOrAdmin);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, dirtyFields },
  } = useForm<EditIncidentFormValues>({
    defaultValues: {
      status: incident.status,
      severity: incident.severity,
      currentAssignee: incident.currentAssignee?.id ?? "",
      resolutionSummary: incident.resolutionSummary ?? "",
      serviceConfirmedWorking: false,
    },
  });

  const watchedStatus = watch("status");
  const isResolving =
    watchedStatus === "RESOLVED" && incident.status !== "RESOLVED";
  const hasChanges = Boolean(
    dirtyFields.status || dirtyFields.severity || dirtyFields.currentAssignee,
  );

  const onSubmit = (values: EditIncidentFormValues) => {
    if (!hasChanges) return;

    updateIncident.mutate(
      {
        ...(dirtyFields.status
          ? { status: values.status as IncidentUpdateStatus }
          : {}),
        ...(dirtyFields.severity ? { severity: values.severity } : {}),
        ...(isLeadOrAdmin && dirtyFields.currentAssignee
          ? { currentAssignee: values.currentAssignee || null }
          : {}),
        ...(isResolving
          ? {
              resolutionSummary: values.resolutionSummary.trim(),
              serviceConfirmedWorking: true,
            }
          : {}),
      },
      { onSuccess: onClose },
    );
  };

  // Ensure current assignee is always on option even before teamMembers loads
  const assigneeOptions: UserSummary[] =
    incident.currentAssignee &&
    !teamMembers.some((m) => m.id === incident.currentAssignee?.id)
      ? [incident.currentAssignee, ...teamMembers]
      : teamMembers;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-4 rounded-lg bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Update Incidents</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700">
              Status
            </label>
            <select
              {...register("status")}
              disabled={
                incident.status === "CLOSED" || allowedStatuses.length <= 1
              }
              className="w-full rounded border px-3 py-2 text-sm disabled:bg-gray-100"
            >
              {incident.status === "CLOSED" ? (
                <option value="CLOSED">CLOSED</option>
              ) : (
                allowedStatuses.map((s) => (
                  <option key={s} value={s}>
                    {s === "OPEN" && incident.status === "RESOLVED"
                      ? "OPEN (Reopen"
                      : s}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700">
              Severity
            </label>
            <select
              {...register("severity")}
              className="w-full rounded border px-3 py-2 text-sm"
            >
              {SEVERITIES.map((sev) => (
                <option key={sev} value={sev}>
                  {sev}
                </option>
              ))}
            </select>
          </div>

          {isLeadOrAdmin && (
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700">
                Assignee (Team Lead / Admin)
              </label>
              <select
                {...register("currentAssignee")}
                className="w-full rounded border px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {assigneeOptions.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isResolving && (
            <div className="space-y-3 rounded border border-amber-200 bg-amber-50 p-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Resolution Summary *
                </label>
                <textarea
                  rows={3}
                  {...register("resolutionSummary", {
                    validate: (v) =>
                      !isResolving ||
                      v.trim().length > 0 ||
                      "Resolution summary is required",
                  })}
                  placeholder="What fixed the incident?"
                  className="w-full rounded border bg-white px-3 py-2 text-sm"
                />
                {errors.resolutionSummary && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.resolutionSummary.message}
                  </p>
                )}
              </div>

              <div>
                <label className="flex items-center gap-2 text-xs text-gray-700">
                  <input
                    type="checkbox"
                    {...register("serviceConfirmedWorking", {
                      validate: (v) =>
                        !isResolving ||
                        v ||
                        "You must confirm the service is working",
                    })}
                  />
                  I confirm the affected service is verified working
                </label>
                {errors.serviceConfirmedWorking && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.serviceConfirmedWorking.message}
                  </p>
                )}
              </div>
            </div>
          )}

          {updateIncident.isError && (
            <p className="rounded bg-red-50 p-2 text-xs text-red-700">
              {updateIncident.error.message}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="submit"
              disabled={!hasChanges || updateIncident.isPending}
              className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {updateIncident.isPending ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default UpdateIncidentModal;
