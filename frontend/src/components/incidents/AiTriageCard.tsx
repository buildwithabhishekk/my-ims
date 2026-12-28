import { CircleAlert, Clock, Sparkles, TriangleAlert } from "lucide-react";
import type { AiTriage, Severity } from "../../features/incidents.types";
import { SeverityBadge } from "../ui/Primitives";

const SEVERITY_RANK: Record<Severity, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

const AiTriageCard = ({
  triage,
  currentSeverity,
}: {
  triage: AiTriage;
  currentSeverity?: Severity;
}) => {
  const confidencePct =
    triage.confidence !== null ? Math.round(triage.confidence * 100) : null;
  const suggestsUpgrade =
    triage.status === "COMPLETED" &&
    currentSeverity !== undefined &&
    triage.suggestedSeverity !== null &&
    SEVERITY_RANK[triage.suggestedSeverity] < SEVERITY_RANK[currentSeverity];

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            AI Alert Triage
          </h3>
        </div>
        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          Advisory Only
        </span>
      </div>

      {triage.status === "PENDING" && (
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600 dark:border-gray-800 dark:bg-gray-950/60 dark:text-gray-400">
          <Clock className="h-4 w-4 animate-pulse text-amber-500" />
          <span>
            Asynchronous AI triage is in progress. Human severity confirmation
            is never blocked.
          </span>
        </div>
      )}

      {triage.status === "UNAVAILABLE" && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
          <CircleAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            AI triage was unavailable for the latest alert. Continue manual
            severity confirmation normally.
          </span>
        </div>
      )}

      {triage.status === "COMPLETED" && (
        <div className="space-y-3">
          {suggestsUpgrade && triage.suggestedSeverity && currentSeverity && (
            <div className="flex items-start gap-2 rounded-lg border border-orange-300 bg-orange-50 p-2.5 text-xs text-orange-900 dark:border-orange-500/40 dark:bg-orange-950/35 dark:text-orange-200">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400" />
              <span>
                AI suggests{" "}
                <strong className="font-mono">
                  {triage.suggestedSeverity}
                </strong>{" "}
                (higher than current{" "}
                <strong className="font-mono">{currentSeverity}</strong>).
                Review and confirm via Actions.
              </span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5 dark:border-gray-800 dark:bg-gray-950/60">
              <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                Suggested Severity
              </span>
              <div className="mt-1">
                {triage.suggestedSeverity ? (
                  <SeverityBadge severity={triage.suggestedSeverity} />
                ) : (
                  <span className="text-xs text-gray-400">—</span>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5 dark:border-gray-800 dark:bg-gray-950/60">
              <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                Category
              </span>
              <span className="mt-1 block truncate text-xs font-semibold text-gray-900 dark:text-gray-100">
                {triage.category ?? "Uncategorized"}
              </span>
            </div>
          </div>

          {confidencePct !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400">
                  Model Confidence
                </span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {confidencePct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{ width: `${confidencePct}%` }}
                />
              </div>
            </div>
          )}

          {triage.reasoningSummary && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-700 dark:border-gray-800 dark:bg-gray-950/60 dark:text-gray-300">
              {triage.reasoningSummary}
            </div>
          )}

          {triage.evidence.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Triage Signals ({triage.evidence.length})
              </span>
              <ul className="space-y-1.5">
                {triage.evidence.map((ev, idx) => (
                  <li
                    key={`${ev.reference}-${idx}`}
                    className="rounded-lg border border-gray-200 p-2 text-xs dark:border-gray-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-gray-800 dark:text-gray-200">
                        {ev.type}
                      </span>
                      <span className="font-mono text-[10px] text-gray-400">
                        {ev.reference}
                      </span>
                    </div>
                    <p className="mt-1 text-gray-600 dark:text-gray-400">
                      {ev.excerpt}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(triage.model || triage.generatedAt) && (
            <div className="border-t border-gray-200 pt-2 font-mono text-[10px] text-gray-400 dark:border-gray-800">
              {triage.modelVersion ?? triage.model ?? "AI"} ·{" "}
              {triage.generatedAt
                ? new Date(triage.generatedAt).toLocaleString()
                : ""}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default AiTriageCard;
