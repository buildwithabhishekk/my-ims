import type { User, userRole } from "./auth.api";
import type { IncidentStatus } from "../features/incidents.types";

export function isAdmin(user: User | null | undefined): boolean {
  return user?.role === "ADMIN";
}

export function isTeamLeadOrAdmin(user: User | null | undefined): boolean {
  return user?.role === "TEAM_LEAD" || user?.role === "ADMIN";
}

export function hasAssignedTeam(user: User | null | undefined): boolean {
  return Boolean(user?.teamId);
}

export function isUnresolvedStatus(status: IncidentStatus): boolean {
  return (
    status === "OPEN" ||
    status === "ACKNOWLEDGED" ||
    status === "MITIGATING"
  );
}

/** I3: Any role in the team can acknowledge an OPEN incident. */
export function canAcknowledge(
  user: User | null | undefined,
  status: IncidentStatus,
): boolean {
  return Boolean(user?.teamId) && status === "OPEN";
}

/** I4: Escalation chain members confirm severity on ACKNOWLEDGED -> MITIGATING. */
export function canConfirmSeverity(
  user: User | null | undefined,
  status: IncidentStatus,
): boolean {
  return Boolean(user?.teamId) && status === "ACKNOWLEDGED";
}

/** I5: Change severity in OPEN (TL/Admin only) or ACKNOWLEDGED/MITIGATING (chain members). */
export function canChangeSeverity(
  user: User | null | undefined,
  status: IncidentStatus,
): boolean {
  if (!user?.teamId) return false;
  if (status === "OPEN") return isTeamLeadOrAdmin(user);
  return status === "ACKNOWLEDGED" || status === "MITIGATING";
}

/** I6/I7: Team Lead and Admin may assign, reassign, or unassign unresolved incidents. */
export function canManageAssignment(
  user: User | null | undefined,
  status: IncidentStatus,
): boolean {
  return Boolean(user?.teamId) && isTeamLeadOrAdmin(user) && isUnresolvedStatus(status);
}

/** I8: Team Lead/Admin always; Engineer only when currentAssignee matches userId. */
export function canResolveIncident(
  user: User | null | undefined,
  status: IncidentStatus,
  currentAssigneeId: string | null,
): boolean {
  if (!user?.teamId || status !== "MITIGATING") return false;
  if (isTeamLeadOrAdmin(user)) return true;
  return currentAssigneeId === user.userId;
}

/** I10: Any team member can comment until incident is CLOSED. */
export function canCommentOnIncident(
  user: User | null | undefined,
  status: IncidentStatus,
): boolean {
  return Boolean(user?.teamId) && status !== "CLOSED";
}

export function formatRoleLabel(role: userRole): string {
  if (role === "TEAM_LEAD") return "Team Lead";
  if (role === "ADMIN") return "Admin";
  return "Engineer";
}
