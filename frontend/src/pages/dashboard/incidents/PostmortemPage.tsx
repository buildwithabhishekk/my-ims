import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import {
  CircleAlert,
  CircleCheck,
  Clock,
  FileText,
  RotateCcw,
  Save,
} from "lucide-react";
import {
  POSTMORTEM_TEXT_FIELDS,
  useApprovePostmortem,
  useCreateManualPostmortem,
  useEditPostmortem,
  usePostmortem,
  useRetryPostmortem,
  type PostmortemTextField,
} from "../../../features/postmortem.api";
import type { Severity } from "../../../features/incidents.types";
import {
  ErrorBanner,
  SeverityBadge,
} from "../../../components/ui/Primitives";
import ConfirmApproveModal from "../../../modals/postmortem/ConfirmApproveModal";

const FIELD_LABELS: Record<PostmortemTextField, string> = {
  summary: "Executive Summary",
  impact: "Customer & Service Impact",
  detection: "Detection & Alerting",
  timeline: "Incident Timeline",
  rootCause: "Root Cause",
  contributingFactors: "Contributing Factors",
  resolution: "Resolution & Recovery",
  correctiveActions: "Corrective Actions",
  preventiveActions: "Preventive Actions",
};

const SEVERITIES: Severity[] = ["P0", "P1", "P2", "P3"];

const PostmortemPage = () => {
  const { incidentId } = useParams();
  const query = usePostmortem(incidentId);
  const editMutation = useEditPostmortem(incidentId ?? "");
  const approveMutation = useApprovePostmortem(incidentId ?? "");
  const retryMutation = useRetryPostmortem(incidentId ?? "");
  const manualMutation = useCreateManualPostmortem(incidentId ?? "");

  const [draftOverrides, setDraftOverrides] = useState<
    Partial<Record<PostmortemTextField, string>>
  >({});
  const [unknownsOverride, setUnknownsOverride] = useState<string | undefined>(
    undefined,
  );
  const [riskOverride, setRiskOverride] = useState<Severity | undefined>(
    undefined,
  );
  const [showApproveModal, setShowApproveModal] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const pm = query.data;

  const getFieldValue = (field: PostmortemTextField) =>
    draftOverrides[field] ?? pm?.[field] ?? "";

  const currentUnknowns = unknownsOverride ?? pm?.unknowns ?? "";
  const currentRisk: Severity = riskOverride ?? pm?.riskLevel ?? "P1";

  const handleSaveDraft = (e: FormEvent) => {
    e.preventDefault();
    if (!pm) return;
    setSavedNotice(false);

    const payload: Record<string, string | null> = {};
    for (const field of POSTMORTEM_TEXT_FIELDS) {
      if (draftOverrides[field] !== undefined) {
        payload[field] = draftOverrides[field]!.trim();
      }
    }
    if (unknownsOverride !== undefined) {
      payload.unknowns = unknownsOverride.trim() || null;
    }
    if (riskOverride !== undefined) {
      payload.riskLevel = riskOverride;
    }
    if (Object.keys(payload).length === 0) return;

    editMutation.mutate(payload, {
      onSuccess: () => {
        setDraftOverrides({});
        setUnknownsOverride(undefined);
        setRiskOverride(undefined);
        setSavedNotice(true);
      },
    });
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    manualMutation.mutate(
      {
        summary: getFieldValue("summary").trim(),
        impact: getFieldValue("impact").trim(),
        detection: getFieldValue("detection").trim(),
        timeline: getFieldValue("timeline").trim(),
        rootCause: getFieldValue("rootCause").trim(),
        contributingFactors: getFieldValue("contributingFactors").trim(),
        resolution: getFieldValue("resolution").trim(),
        correctiveActions: getFieldValue("correctiveActions").trim(),
        preventiveActions: getFieldValue("preventiveActions").trim(),
        unknowns: currentUnknowns.trim() || null,
        riskLevel: currentRisk,
      },
      {
        onSuccess: () => {
          setShowManualForm(false);
          setDraftOverrides({});
        },
      },
    );
  };

  const isDirty =
    Object.keys(draftOverrides).length > 0 ||
    unknownsOverride !== undefined ||
    riskOverride !== undefined;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            to={`/dashboard/incidents/${incidentId}`}
            className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
          >
            ← Back to Incident
          </Link>
          <div className="mt-1 flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Incident Postmortem
            </h1>
          </div>
        </div>

        {pm && (
          <div className="flex flex-wrap items-center gap-2">
            {pm.riskLevel && <SeverityBadge severity={pm.riskLevel} />}
            <span className="rounded-md bg-gray-100 px-2.5 py-1 font-mono text-xs font-semibold text-gray-700 dark:bg-gray-800 dark:text-gray-200">
              Gen: {pm.generationStatus}
            </span>
            <span
              className={`rounded-md px-2.5 py-1 font-mono text-xs font-semibold ${
                pm.reviewStatus === "REVIEWED"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                  : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
              }`}
            >
              Review: {pm.reviewStatus}
            </span>
          </div>
        )}
      </div>

      {query.isPending ? (
        <div className="h-56 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : query.isError ? (
        <ErrorBanner
          error={query.error}
          title="Postmortem unavailable"
          onRetry={() => query.refetch()}
        />
      ) : !pm ? null : pm.generationStatus === "GENERATING" ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-gray-200 bg-white p-12 text-center dark:border-gray-800 dark:bg-gray-900">
          <Clock className="mb-3 h-8 w-8 animate-spin text-emerald-500" />
          <h2 className="text-base font-semibold">
            Generating AI Postmortem Draft…
          </h2>
          <p className="mt-1 max-w-md text-xs text-gray-500 dark:text-gray-400">
            The postmortem worker is synthesizing incident description,
            severity, and responder comments. Polling every 5 seconds.
          </p>
        </div>
      ) : pm.generationStatus === "FAILED" && !showManualForm ? (
        <div className="space-y-4 rounded-xl border border-red-300 bg-red-50 p-6 dark:border-red-500/35 dark:bg-red-950/30">
          <div className="flex items-start gap-3">
            <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-red-900 dark:text-red-200">
                AI Postmortem Generation Failed (
                {pm.failureReason ?? "AI_UNAVAILABLE"})
              </h2>
              <p className="text-xs text-red-800/90 dark:text-red-300/90">
                The incident remains <strong>RESOLVED</strong>. Any team member
                can retry AI generation (P4), or an escalation-chain member can
                write the postmortem manually and close the incident (P5).
              </p>
            </div>
          </div>

          {retryMutation.isError && (
            <ErrorBanner error={retryMutation.error} title="Retry failed" />
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={retryMutation.isPending}
              onClick={() => retryMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {retryMutation.isPending
                ? "Queueing Retry…"
                : "Retry AI Draft (P4)"}
            </button>
            <button
              type="button"
              onClick={() => setShowManualForm(true)}
              className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-gray-950"
            >
              Write Manual Postmortem &amp; Close (P5)
            </button>
          </div>
        </div>
      ) : pm.reviewStatus === "REVIEWED" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-200">
            <div className="flex items-center gap-2">
              <CircleCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>
                Reviewed by{" "}
                <strong>{pm.review?.reviewedBy.name ?? "Chain Member"}</strong>{" "}
                {pm.review
                  ? `on ${new Date(pm.review.reviewedAt).toLocaleString()}`
                  : ""}
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              {pm.mttrMinutes !== null && <span>MTTR: {pm.mttrMinutes}m</span>}
              <span>
                {pm.aiGenerated
                  ? `AI (${pm.provenance.modelVersion ?? pm.provenance.model ?? "model"})`
                  : "Manual Authoring"}
              </span>
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900">
            {POSTMORTEM_TEXT_FIELDS.map((field) => (
              <div
                key={field}
                className="border-b border-gray-200 pb-4 last:border-none last:pb-0 dark:border-gray-800"
              >
                <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                  {FIELD_LABELS[field]}
                </h3>
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-200">
                  {pm[field] ?? "—"}
                </p>
              </div>
            ))}
            {pm.unknowns && (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                  Unknowns &amp; Open Questions
                </h3>
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-200">
                  {pm.unknowns}
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={showManualForm ? handleManualSubmit : handleSaveDraft}
          className="space-y-5 rounded-xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-4 dark:border-gray-800">
            <div>
              <h2 className="text-sm font-semibold">
                {showManualForm
                  ? "Manual Postmortem Authoring (P5)"
                  : "Editable AI Draft (P2)"}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {showManualForm
                  ? "Submitting manually marks this postmortem REVIEWED and atomically closes the incident (chain members only)."
                  : "Refine any section below, save changes, then approve to close the incident."}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">
                Risk Level
              </label>
              <select
                value={currentRisk}
                onChange={(e) => setRiskOverride(e.target.value as Severity)}
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-gray-700 dark:bg-gray-950"
              >
                {SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {savedNotice && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-300">
              Draft changes saved.
            </div>
          )}

          {editMutation.isError && (
            <ErrorBanner error={editMutation.error} title="Save failed" />
          )}
          {manualMutation.isError && (
            <ErrorBanner
              error={manualMutation.error}
              title="Manual postmortem rejected"
            />
          )}

          <div className="space-y-4">
            {POSTMORTEM_TEXT_FIELDS.map((field) => (
              <div key={field}>
                <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {FIELD_LABELS[field]} {showManualForm ? "*" : ""}
                </label>
                <textarea
                  rows={3}
                  required={showManualForm}
                  value={getFieldValue(field)}
                  onChange={(e) => {
                    setSavedNotice(false);
                    setDraftOverrides((prev) => ({
                      ...prev,
                      [field]: e.target.value,
                    }));
                  }}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                />
              </div>
            ))}

            <div>
              <label className="mb-1 block text-xs font-semibold text-amber-700 dark:text-amber-400">
                Unknowns / Missing Telemetry (optional)
              </label>
              <textarea
                rows={2}
                value={currentUnknowns}
                onChange={(e) => {
                  setSavedNotice(false);
                  setUnknownsOverride(e.target.value);
                }}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 pt-4 dark:border-gray-800">
            {showManualForm ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowManualForm(false)}
                  className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={manualMutation.isPending}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
                >
                  {manualMutation.isPending
                    ? "Submitting…"
                    : "Submit Manual Postmortem & Close"}
                </button>
              </>
            ) : (
              <>
                <button
                  type="submit"
                  disabled={!isDirty || editMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-45 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200"
                >
                  <Save className="h-3.5 w-3.5" />
                  {editMutation.isPending ? "Saving…" : "Save Draft (P2)"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    approveMutation.reset();
                    setShowApproveModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
                >
                  <CircleCheck className="h-3.5 w-3.5" />
                  Approve &amp; Close Incident (P3)
                </button>
              </>
            )}
          </div>
        </form>
      )}

      {showApproveModal && (
        <ConfirmApproveModal
          isPending={approveMutation.isPending}
          error={approveMutation.error}
          onClose={() => setShowApproveModal(false)}
          onConfirm={() =>
            approveMutation.mutate(undefined, {
              onSuccess: () => setShowApproveModal(false),
            })
          }
        />
      )}
    </div>
  );
};

export default PostmortemPage;
