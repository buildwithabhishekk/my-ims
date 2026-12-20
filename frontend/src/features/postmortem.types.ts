import type { Severity, UserSummary } from "./incidents.types";

export type PostmortemGenerationStatus = "GENERATING" | "DRAFT" | "FAILED";
export type PostmortemReviewStatus = "PENDING" | "REJECTED" | "REVIEWED";
export type PostmortemFailureReason =
  | "AI_UNAVAILABLE"
  | "OUTPUT_INVALID"
  | "INSUFFICIENT_CONTEXT";

export const POSTMORTEM_TEXT_FIELDS = [
  "summary",
  "impact",
  "detection",
  "timeline",
  "rootCause",
  "contributingFactors",
  "resolution",
  "correctiveActions",
  "preventiveActions",
] as const;

export const POSTMORTEM_CONTENT_FIELDS = [
  ...POSTMORTEM_TEXT_FIELDS,
  "unknowns",
  "riskLevel",
] as const;

export type PostmortemTextField = (typeof POSTMORTEM_TEXT_FIELDS)[number];

export type PostmortemContentUpdate = Partial<
  Record<PostmortemTextField, string> & {
    unknowns: string | null;
    riskLevel: Severity;
  }
>;

export type PostmortemResponse = {
  id: string;
  incidentId: string;
  generationStatus: PostmortemGenerationStatus;
  reviewStatus: PostmortemReviewStatus;
  aiGenerated: boolean;
  summary: string | null;
  impact: string | null;
  detection: string | null;
  timeline: string | null;
  rootCause: string | null;
  contributingFactors: string | null;
  resolution: string | null;
  correctiveActions: string | null;
  preventiveActions: string | null;
  unknowns: string | null;
  mttrMinutes: number | null;
  riskLevel: Severity | null;
  provenance: {
    model: string | null;
    modelVersion: string | null;
    generatedAt: string | null;
  };
  review: { reviewedBy: UserSummary; reviewedAt: string } | null;
  failureReason: PostmortemFailureReason | null;
};

export interface CreateManualPostmortemDto {
  summary: string;
  impact: string;
  detection: string;
  timeline: string;
  rootCause: string;
  contributingFactors: string;
  resolution: string;
  correctiveActions: string;
  preventiveActions: string;
  unknowns?: string | null;
  riskLevel: Severity;
}
