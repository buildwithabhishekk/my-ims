import { Link } from "react-router";
import {
  BookOpen,
  ExternalLink,
  FileText,
  History,
  Layers,
  Radio,
  Shield,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  parseEvidenceProvenance,
  type EvidenceItem,
  type EvidenceReliabilityType,
} from "../../features/investigations.types";

interface SourceStyleMeta {
  label: string;
  Icon: LucideIcon;
  className: string;
}

const SOURCE_STYLES: Record<string, SourceStyleMeta> = {
  INCIDENT: {
    label: "Active Incident",
    Icon: TriangleAlert,
    className:
      "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300",
  },
  POSTMORTEM: {
    label: "Postmortem",
    Icon: FileText,
    className:
      "border-violet-300 bg-violet-100 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300",
  },
  RUNBOOK: {
    label: "Runbook",
    Icon: BookOpen,
    className:
      "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  SOP: {
    label: "SOP",
    Icon: Shield,
    className:
      "border-indigo-300 bg-indigo-100 text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300",
  },
  ARCHITECTURE_DOC: {
    label: "Architecture Doc",
    Icon: Layers,
    className:
      "border-cyan-300 bg-cyan-100 text-cyan-800 dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-cyan-300",
  },
  PAST_INCIDENT: {
    label: "Past Incident",
    Icon: History,
    className:
      "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300",
  },
  ALERT_HISTORY: {
    label: "Alert History",
    Icon: Radio,
    className:
      "border-orange-300 bg-orange-100 text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300",
  },
};

const RELIABILITY_STYLES: Record<EvidenceReliabilityType, string> = {
  FACT: "border-emerald-400/60 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
  INFERENCE:
    "border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-300",
  UNKNOWN:
    "border-gray-300 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300",
};

export function EvidenceSourceBadge({ sourceType }: { sourceType: string }) {
  const key = sourceType.toUpperCase();
  const meta = SOURCE_STYLES[key] ?? {
    label: sourceType,
    Icon: FileText,
    className:
      "border-gray-300 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300",
  };
  const Icon = meta.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.className}`}
    >
      <Icon className="h-3 w-3" />
      {meta.label}
    </span>
  );
}

export function EvidenceReliabilityBadge({
  evidenceType,
}: {
  evidenceType: EvidenceReliabilityType;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${RELIABILITY_STYLES[evidenceType]}`}
    >
      {evidenceType}
    </span>
  );
}

export function EvidenceProvenanceLink({
  item,
  currentIncidentId,
}: {
  item: Pick<EvidenceItem, "sourceType" | "sourceReference">;
  currentIncidentId?: string;
}) {
  const parsed = parseEvidenceProvenance(item, currentIncidentId);

  if (parsed.internalRoute) {
    return (
      <Link
        to={parsed.internalRoute}
        className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 hover:underline dark:text-emerald-400"
      >
        <span>{parsed.displayLabel}</span>
        {parsed.sectionHint && (
          <span className="text-gray-400">({parsed.sectionHint})</span>
        )}
        <ExternalLink className="h-3 w-3" />
      </Link>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-gray-600 dark:text-gray-300">
      <span className="rounded bg-gray-100 px-1.5 py-0.5 dark:bg-gray-800">
        {parsed.displayLabel}
      </span>
      {parsed.sectionHint && (
        <span className="text-gray-400">§ {parsed.sectionHint}</span>
      )}
    </span>
  );
}
