import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Layers, SlidersHorizontal } from "lucide-react";
import {
  RAG_EVIDENCE_SOURCE_TYPES,
  useInvestigationDetail,
  type EvidenceReliabilityType,
} from "../../../features/investigations.api";
import {
  EvidenceProvenanceLink,
  EvidenceReliabilityBadge,
  EvidenceSourceBadge,
} from "../../../components/investigations/EvidenceSourceBadge";
import { EmptyState, ErrorBanner } from "../../../components/ui/Primitives";

const EvidencePage = () => {
  const params = useParams();
  const [searchParams] = useSearchParams();

  const incidentId = params.incidentId ?? searchParams.get("incidentId") ?? undefined;
  const investigationId = params.investigationId ?? params.id;

  const [sourceFilter, setSourceFilter] = useState<string>("ALL");
  const [reliabilityFilter, setReliabilityFilter] = useState<
    EvidenceReliabilityType | "ALL"
  >("ALL");

  const { data, isPending, isError, error, refetch } = useInvestigationDetail(
    incidentId,
    investigationId,
  );

  const filtered = useMemo(() => {
    const all = data?.evidence ?? [];
    return all.filter((ev) => {
      if (sourceFilter !== "ALL" && ev.sourceType.toUpperCase() !== sourceFilter) {
        return false;
      }
      if (
        reliabilityFilter !== "ALL" &&
        ev.evidenceType !== reliabilityFilter
      ) {
        return false;
      }
      return true;
    });
  }, [data, sourceFilter, reliabilityFilter]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to={
              incidentId
                ? `/dashboard/incidents/${incidentId}/investigations`
                : "/dashboard/investigations"
            }
            className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
          >
            ← Back to Investigation Brief
          </Link>
          <div className="mt-1 flex items-center gap-2">
            <Layers className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Evidence Provenance Explorer
            </h1>
          </div>
          {investigationId && (
            <p className="mt-0.5 font-mono text-xs text-gray-500 dark:text-gray-400">
              Investigation: {investigationId}
            </p>
          )}
        </div>
      </div>

      {!incidentId || !investigationId ? (
        <EmptyState
          title="Missing incident or investigation ID"
          description="Open Evidence Explorer from a completed investigation brief so both incidentId and investigationId are supplied."
        />
      ) : isPending ? (
        <div className="h-56 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : isError ? (
        <ErrorBanner
          error={error}
          title="Failed to load investigation evidence"
          onRetry={() => refetch()}
        />
      ) : (
        <>
          <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-gray-500 dark:text-gray-400">
                <SlidersHorizontal className="h-3.5 w-3.5" /> Source:
              </span>
              {(["ALL", ...RAG_EVIDENCE_SOURCE_TYPES] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setSourceFilter(src)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    sourceFilter === src
                      ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-gray-950"
                      : "border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
                  }`}
                >
                  {src.replaceAll("_", " ")}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                Reliability:
              </span>
              {(["ALL", "FACT", "INFERENCE", "UNKNOWN"] as const).map((rel) => (
                <button
                  key={rel}
                  type="button"
                  onClick={() => setReliabilityFilter(rel)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    reliabilityFilter === rel
                      ? "bg-amber-600 text-white dark:bg-amber-500 dark:text-gray-950"
                      : "border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
                  }`}
                >
                  {rel}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title="No matching evidence records"
              description="Try clearing the source or reliability filter above."
            />
          ) : (
            <div className="space-y-3">
              {filtered.map((ev, idx) => (
                <article
                  key={ev.id}
                  className="space-y-2.5 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-gray-900 px-2 py-0.5 font-mono text-xs font-bold text-white dark:bg-gray-800 dark:text-emerald-300">
                        E{idx + 1}
                      </span>
                      <EvidenceSourceBadge sourceType={ev.sourceType} />
                      <EvidenceReliabilityBadge evidenceType={ev.evidenceType} />
                    </div>
                    <EvidenceProvenanceLink
                      item={ev}
                      currentIncidentId={data.incidentId}
                    />
                  </div>
                  <p className="text-xs leading-relaxed text-gray-700 dark:text-gray-300">
                    {ev.relevance ?? "No relevance annotation recorded."}
                  </p>
                  <div className="font-mono text-[10px] text-gray-400">
                    Evidence UUID: {ev.id} · Raw Ref: {ev.sourceReference}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default EvidencePage;
