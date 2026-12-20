import { useMemo, useState } from "react";
import { Link } from "react-router";
import {
  CircleCheck,
  Compass,
  ExternalLink,
  Info,
  ListChecks,
  TriangleAlert,
} from "lucide-react";
import type {
  EvidenceReliabilityType,
  InvestigationResponse,
} from "../../features/investigations.types";
import {
  EvidenceProvenanceLink,
  EvidenceReliabilityBadge,
  EvidenceSourceBadge,
} from "./EvidenceSourceBadge";

const InvestigationBriefView = ({
  investigation,
  showEvidenceExplorerLink = true,
}: {
  investigation: InvestigationResponse;
  showEvidenceExplorerLink?: boolean;
}) => {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [reliabilityFilter, setReliabilityFilter] = useState<
    EvidenceReliabilityType | "ALL"
  >("ALL");

  const evidenceIndexById = useMemo(() => {
    const map = new Map<string, number>();
    investigation.evidence.forEach((ev, idx) => map.set(ev.id, idx + 1));
    return map;
  }, [investigation.evidence]);

  const filteredEvidence = useMemo(() => {
    if (reliabilityFilter === "ALL") return investigation.evidence;
    return investigation.evidence.filter(
      (ev) => ev.evidenceType === reliabilityFilter,
    );
  }, [investigation.evidence, reliabilityFilter]);

  const brief = investigation.brief;
  if (!brief) return null;

  const jumpToEvidence = (id: string) => {
    setReliabilityFilter("ALL");
    setHighlightedId(id);
    const el = document.getElementById(`evidence-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/70 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/25 dark:text-amber-200">
        <div className="flex items-center gap-2">
          <Info className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>Advisory brief:</strong> Facts are separated from
            inferences. This analysis never modifies incident state.
          </span>
        </div>
        <div className="font-mono text-[11px] text-amber-900/80 dark:text-amber-300/80">
          {investigation.provenance.modelVersion ??
            investigation.provenance.model ??
            "AI"}
          {investigation.completedAt
            ? ` · ${new Date(investigation.completedAt).toLocaleString()}`
            : ""}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
          Executive Summary
        </h4>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-200">
          {brief.summary}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2">
            <CircleCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              Grounded Findings ({brief.findings.length})
            </h4>
          </div>
          {brief.findings.length === 0 ? (
            <p className="text-xs text-gray-500">No factual findings listed.</p>
          ) : (
            <ul className="space-y-2.5">
              {brief.findings.map((finding, idx) => (
                <li
                  key={idx}
                  className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-800 dark:border-gray-800 dark:bg-gray-950/60 dark:text-gray-200"
                >
                  <p>{finding.text}</p>
                  {finding.evidenceIds.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {finding.evidenceIds.map((evId) => (
                        <button
                          key={evId}
                          type="button"
                          onClick={() => jumpToEvidence(evId)}
                          className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:hover:bg-emerald-500/30"
                        >
                          [E{evidenceIndexById.get(evId) ?? "?"}]
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-amber-500" />
            <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              Possible Areas to Investigate ({brief.possibleAreas.length})
            </h4>
          </div>
          {brief.possibleAreas.length === 0 ? (
            <p className="text-xs text-gray-500">
              No additional hypotheses identified.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {brief.possibleAreas.map((area, idx) => (
                <li
                  key={idx}
                  className="rounded-lg border border-dashed border-amber-300/80 bg-amber-50/40 p-3 text-xs leading-relaxed text-gray-800 dark:border-amber-500/30 dark:bg-amber-950/15 dark:text-gray-200"
                >
                  <p>{area.text}</p>
                  {area.evidenceIds.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {area.evidenceIds.map((evId) => (
                        <button
                          key={evId}
                          type="button"
                          onClick={() => jumpToEvidence(evId)}
                          className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 transition-colors hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:hover:bg-amber-500/30"
                        >
                          [E{evidenceIndexById.get(evId) ?? "?"}]
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            Suggested Next Steps ({brief.suggestedSteps.length})
          </h4>
        </div>
        {brief.suggestedSteps.length === 0 ? (
          <p className="text-xs text-gray-500">No suggested steps provided.</p>
        ) : (
          <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-gray-800 dark:text-gray-200">
            {brief.suggestedSteps.map((step, idx) => (
              <li key={idx} className="pl-1">
                <span>{step.text}</span>
                {step.evidenceIds && step.evidenceIds.length > 0 && (
                  <span className="ml-2 inline-flex flex-wrap gap-1">
                    {step.evidenceIds.map((evId) => (
                      <button
                        key={evId}
                        type="button"
                        onClick={() => jumpToEvidence(evId)}
                        className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-gray-700 hover:bg-emerald-100 hover:text-emerald-800 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-emerald-500/20 dark:hover:text-emerald-300"
                      >
                        [E{evidenceIndexById.get(evId) ?? "?"}]
                      </button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {brief.limitations && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-500/35 dark:bg-amber-950/30">
          <div className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-300">
                Limitations &amp; Knowledge Gaps
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                {brief.limitations}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              Cited Evidence ({investigation.evidence.length})
            </h4>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              Server-verified provenance across incidents, postmortems,
              runbooks, SOPs, architecture docs &amp; alert history.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["ALL", "FACT", "INFERENCE", "UNKNOWN"] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setReliabilityFilter(type)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  reliabilityFilter === type
                    ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-gray-950"
                    : "border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
                }`}
              >
                {type}
              </button>
            ))}

            {showEvidenceExplorerLink && (
              <Link
                to={`/dashboard/incidents/${investigation.incidentId}/investigations/${investigation.id}/evidences`}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300"
              >
                Full Explorer
                <ExternalLink className="h-3 w-3" />
              </Link>
            )}
          </div>
        </div>

        <div className="space-y-2.5">
          {filteredEvidence.map((ev) => {
            const num = evidenceIndexById.get(ev.id) ?? 0;
            const isHighlighted = highlightedId === ev.id;
            return (
              <div
                key={ev.id}
                id={`evidence-${ev.id}`}
                className={`rounded-xl border p-3.5 transition-all ${
                  isHighlighted
                    ? "border-emerald-500 bg-emerald-50/60 ring-2 ring-emerald-500/30 dark:bg-emerald-500/10"
                    : "border-gray-200 bg-gray-50/70 dark:border-gray-800 dark:bg-gray-950/60"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-gray-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-gray-800 dark:text-emerald-300">
                      E{num}
                    </span>
                    <EvidenceSourceBadge sourceType={ev.sourceType} />
                    <EvidenceReliabilityBadge evidenceType={ev.evidenceType} />
                  </div>
                  <EvidenceProvenanceLink
                    item={ev}
                    currentIncidentId={investigation.incidentId}
                  />
                </div>
                {ev.relevance && (
                  <p className="mt-2 text-xs leading-relaxed text-gray-700 dark:text-gray-300">
                    {ev.relevance}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default InvestigationBriefView;
