import type { UserSummary } from "./incidents.types";

export type InvestigationStatus =
  | "REQUESTED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED";

export type InvestigationFailureReason =
  | "AI_UNAVAILABLE"
  | "RETRIEVAL_FAILED"
  | "OUTPUT_INVALID";

export type EvidenceReliabilityType = "FACT" | "INFERENCE" | "UNKNOWN";

export const RAG_EVIDENCE_SOURCE_TYPES = [
  "INCIDENT",
  "POSTMORTEM",
  "RUNBOOK",
  "SOP",
  "ARCHITECTURE_DOC",
  "PAST_INCIDENT",
  "ALERT_HISTORY",
] as const;

export type RagEvidenceSourceType = (typeof RAG_EVIDENCE_SOURCE_TYPES)[number];

export interface EvidenceItem {
  id: string;
  evidenceType: EvidenceReliabilityType;
  sourceType: string;
  sourceReference: string;
  relevance: string | null;
}

export interface InvestigationBrief {
  summary: string;
  findings: { text: string; evidenceIds: string[] }[];
  possibleAreas: { text: string; evidenceIds: string[] }[];
  suggestedSteps: { text: string; evidenceIds?: string[] }[];
  limitations: string | null;
}

export interface InvestigationResponse {
  id: string;
  incidentId: string;
  status: InvestigationStatus;
  requestedBy: UserSummary;
  createdAt: string;
  completedAt: string | null;
  brief: InvestigationBrief | null;
  evidence: EvidenceItem[];
  failureReason: InvestigationFailureReason | null;
  provenance: {
    model: string | null;
    modelVersion: string | null;
  };
}

export interface InvestigationsPage {
  data: InvestigationResponse[];
  pagination: {
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}

export interface ParsedEvidenceProvenance {
  displayLabel: string;
  sectionHint: string | null;
  internalRoute: string | null;
  isDocumentSource: boolean;
}

const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Safely parses Phase 4/5 `sourceReference` strings into clean provenance labels and internal links.
 * Never constructs broken incident URLs for non-incident RUNBOOK / SOP / ARCHITECTURE_DOC chunks.
 */
export function parseEvidenceProvenance(
  item: Pick<EvidenceItem, "sourceType" | "sourceReference">,
  currentIncidentId?: string,
): ParsedEvidenceProvenance {
  const ref = item.sourceReference || "";
  const sourceType = item.sourceType.toUpperCase();

  if (
    sourceType === "RUNBOOK" ||
    sourceType === "SOP" ||
    sourceType === "ARCHITECTURE_DOC"
  ) {
    const pipeIdx = ref.indexOf("|");
    const pathAndSection = pipeIdx >= 0 ? ref.slice(pipeIdx + 1) : ref;
    const [rawPath, section] = pathAndSection.split("#");
    const cleanPath = (rawPath || ref).replace(/^services\/[^/]+\//, "");
    return {
      displayLabel: cleanPath || sourceType,
      sectionHint: section?.trim() || null,
      internalRoute: null,
      isDocumentSource: true,
    };
  }

  if (sourceType === "ALERT_HISTORY") {
    const incMatch = ref.match(/incident:([0-9a-f-]{36})/i);
    const linkedInc = incMatch?.[1];
    return {
      displayLabel: linkedInc
        ? `Historical Alert (${linkedInc.slice(0, 8)}…)`
        : ref,
      sectionHint: null,
      internalRoute: linkedInc ? `/dashboard/incidents/${linkedInc}` : null,
      isDocumentSource: false,
    };
  }

  if (sourceType === "POSTMORTEM") {
    const chunkMatch = ref.match(/#chunk:(\d+)/i);
    const incMatch = ref.match(/incident:([0-9a-f-]{36})/i);
    const bareUuid = !ref.includes(":") ? ref.match(UUID_PATTERN)?.[0] : undefined;
    const linkedIncidentId = incMatch?.[1] ?? bareUuid ?? null;
    return {
      displayLabel: linkedIncidentId
        ? `Reviewed Postmortem (${linkedIncidentId.slice(0, 8)}…)`
        : ref.split("#")[0] || "Reviewed Postmortem",
      sectionHint: chunkMatch ? `Chunk #${chunkMatch[1]}` : null,
      internalRoute: linkedIncidentId
        ? `/dashboard/incidents/${linkedIncidentId}/postmortem`
        : null,
      isDocumentSource: false,
    };
  }

  const uuidMatch = ref.match(UUID_PATTERN);
  const targetId = uuidMatch?.[0] ?? (sourceType === "INCIDENT" ? currentIncidentId : null);
  return {
    displayLabel: targetId
      ? `Incident ${targetId.slice(0, 8)}…`
      : ref || sourceType,
    sectionHint: null,
    internalRoute: targetId ? `/dashboard/incidents/${targetId}` : null,
    isDocumentSource: false,
  };
}
