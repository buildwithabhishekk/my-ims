export type Severity = "P0" | "P1" | "P2" | "P3";
export type IncidentStatus =
  | "OPEN"
  | "ACKNOWLEDGED"
  | "MITIGATING"
  | "RESOLVED"
  | "CLOSED";
export interface ServiceSummary {
  id: string;
  name: string;
}
export interface UserSummary {
  id: string;
  name: string;
}
export type SlaState = "ON_TRACK" | "WARNING" | "BREACHED" | "MET";
export type AlertSourceStatus = "FIRING" | "RESOLVED";

export type SlaClock = {
  thresholdMinutes: number;
  deadlineAt: string;
  state: SlaState;
  metAt: string | null;
};

/** Computed at read time, never stored. */
export type SlaStatus = {
  applicableSeverity: Severity;
  response: SlaClock;
  resolution: SlaClock;
};

//------------------------------------------------------------------------------------------------------------
// 1. Get Incidents list

// Input to api
export const ORDER_BY_VALUES = [
  "createdAt",
  "severity",
  "status",
  "title",
  "affectedServiceId",
  "teamId",
] as const;
export type IncidentOrderBy = (typeof ORDER_BY_VALUES)[number];
export type SortOrder = "asc" | "desc";

export interface ListIncidentsQuery {
  limit?: number;
  cursor?: string;
  status?: IncidentStatus[] | string;
  severity?: Severity[] | string;
  serviceId?: string;
  assigneeId?: string;
  orderBy?: IncidentOrderBy;
  sort?: SortOrder;
}

// Output from API
export interface IncidentListItem {
  id: string;
  title: string;
  status: IncidentStatus;
  severity: Severity;
  service: ServiceSummary;
  currentAssignee: UserSummary | null;
  createdAt: string;
  slaState: { response: SlaState; resolution: SlaState };
}

export interface IncidentFeedPage {
  data: IncidentListItem[];
  pagination: {
    nextCursor: string | null;
    hasMore: boolean;
  };
}

//------------------------------------------------------------------------------------------------------------
// 2. Incident Detail fetch

// 1, TItem: Shape of incident returned by backend
export interface Incident {
  id: string;
  title: string;
  description: string;
  status: IncidentStatus;
  severity: Severity;
  service: ServiceSummary;
  teamId: string;
  currentAssignee: UserSummary | null;
  acknowledgedBy: UserSummary | null;
  severityConfirmedBy: UserSummary | null;
  resolvedBy: UserSummary | null;
  closedBy: UserSummary | null;
  resolutionSummary: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  severityConfirmedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  sla: SlaStatus;
}

// 2. Shape returned by backend of all incidents items

export type AlertSummary = {
  id: string;
  name: string | null;
  environment: string;
  sourceSeverity: string | null;
  initialSeverity: Severity | null;
  sourceStatus: AlertSourceStatus;
  startedAt: string;
  endedAt: string | null;
  sourceUrl: string | null;
  alertSource: { id: string; name: string };
};

export type AiTriageStatus = "PENDING" | "COMPLETED" | "UNAVAILABLE";

export type AiTriageEvidence = {
  type: string;
  reference: string;
  excerpt: string;
};

/** Advisory only; it never changes incident state. */
export type AiTriage = {
  status: AiTriageStatus;
  category: string | null;
  suggestedSeverity: Severity | null;
  confidence: number | null;
  evidence: AiTriageEvidence[];
  reasoningSummary: string | null;
  model: string | null;
  modelVersion: string | null;
  generatedAt: string | null;
};

export type IncidentDetailResponse = Incident & {
  alerts: AlertSummary[];
  aiTriage: AiTriage;
};

export type CommentResponse = {
  id: string;
  title: string | null;
  body: string;
  author: UserSummary;
  createdAt: string;
};

/** The 22 audit event types the timeline exposes; the 8 administrative ones are never returned. */
export const INCIDENT_EVENT_TYPES = [
  "ALERT_RECEIVED",
  "ALERT_DUPLICATE",
  "AI_TRIAGE_COMPLETED",
  "INCIDENT_CREATED",
  "ALERT_GROUPED",
  "ASSIGNED",
  "REASSIGNED",
  "OPEN",
  "ACKNOWLEDGED",
  "SEVERITY_CONFIRMED",
  "COMMENT_ADDED",
  "SLA_WARNING",
  "ESCALATED_L1",
  "ESCALATED_L2",
  "ESCALATED_L3",
  "ESCALATED_L4",
  "SOURCE_ALERT_RESOLVED",
  "RESOLVED",
  "NOTIFIED",
  "POSTMORTEM_GENERATED",
  "POSTMORTEM_REVIEWED",
  "AI_INVESTIGATION_COMPLETED",
  "CLOSED",
] as const;
export type IncidentEventType = (typeof INCIDENT_EVENT_TYPES)[number];

export type TimelineItem = {
  id: string;
  eventType: IncidentEventType;
  /** `null` = system or worker. */
  actor: UserSummary | null;
  details: Record<string, unknown>;
  createdAt: string;
};

export type TimelinePage = {
  data: TimelineItem[];

  pagination: {
    limit: number;
    offset: number;
    hasMore: boolean;
  }
};

export type IncidentUpdateStatus =
  | "ACKNOWLEDGED"
  | "MITIGATING"
  | "RESOLVED"
  | "OPEN";

export interface IncidentComment {
  title?: string;
  body: string;
}

export interface UpdateIncident {
  status?: IncidentUpdateStatus;
  severity?: Severity;
  currentAssignee?: string | null;
  resolutionSummary?: string;
  serviceConfirmedWorking?: boolean;
  comment?: IncidentComment;
}
