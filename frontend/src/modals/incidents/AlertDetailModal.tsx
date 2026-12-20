import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useAlertDetail } from "../../features/incidents.api";
import {
  ErrorBanner,
  ModalShell,
  SeverityBadge,
} from "../../components/ui/Primitives";

const AlertDetailModal = ({
  incidentId,
  alertId,
  onClose,
}: {
  incidentId: string;
  alertId: string;
  onClose: () => void;
}) => {
  const { data, isPending, isError, error, refetch } = useAlertDetail(
    incidentId,
    alertId,
  );
  const [copied, setCopied] = useState(false);

  const formattedPayload = data
    ? JSON.stringify(data.originalPayload, null, 2)
    : "";

  const copyPayload = async () => {
    try {
      await navigator.clipboard.writeText(formattedPayload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <ModalShell
      title={data?.name ?? "Alert Details & Original Payload"}
      subtitle={`Alert ID: ${alertId} (I12)`}
      maxWidth="max-w-2xl"
      onClose={onClose}
    >
      {isPending ? (
        <div className="h-48 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
      ) : isError ? (
        <ErrorBanner
          error={error}
          title="Failed to load alert payload"
          onRetry={() => refetch()}
        />
      ) : (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
              <span className="block text-[10px] uppercase text-gray-400">
                Source Status
              </span>
              <span className="mt-1 block font-semibold">{data.sourceStatus}</span>
            </div>
            <div className="rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
              <span className="block text-[10px] uppercase text-gray-400">
                Initial Severity
              </span>
              <div className="mt-1">
                {data.initialSeverity ? (
                  <SeverityBadge severity={data.initialSeverity} />
                ) : (
                  "—"
                )}
              </div>
            </div>
            <div className="rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
              <span className="block text-[10px] uppercase text-gray-400">
                Environment
              </span>
              <span className="mt-1 block font-semibold">{data.environment}</span>
            </div>
            <div className="rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
              <span className="block text-[10px] uppercase text-gray-400">
                Source Event ID
              </span>
              <span className="mt-1 block truncate font-mono">
                {data.sourceEventId ?? "—"}
              </span>
            </div>
            <div className="col-span-2 rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
              <span className="block text-[10px] uppercase text-gray-400">
                Fingerprint
              </span>
              <span className="mt-1 block truncate font-mono">
                {data.sourceFingerprint ?? "—"}
              </span>
            </div>
          </div>

          {data.summary && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950">
              <span className="block text-[10px] font-semibold uppercase text-gray-400">
                Summary
              </span>
              <p className="mt-1 text-gray-800 dark:text-gray-200">
                {data.summary}
              </p>
            </div>
          )}

          {data.labels.length > 0 && (
            <div>
              <span className="mb-1.5 block text-[10px] font-semibold uppercase text-gray-400">
                Labels
              </span>
              <div className="flex flex-wrap gap-1.5">
                {data.labels.map((lbl) => (
                  <span
                    key={lbl}
                    className="rounded bg-gray-100 px-2 py-0.5 font-mono text-[11px] text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                  >
                    {lbl}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Verbatim Original Payload
              </span>
              <div className="flex items-center gap-2">
                {data.sourceUrl && (
                  <a
                    href={data.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-600 hover:underline dark:text-emerald-400"
                  >
                    Open Source <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={copyPayload}
                  className="inline-flex items-center gap-1 rounded border border-gray-300 px-2 py-1 text-[11px] font-medium hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-500" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy JSON
                    </>
                  )}
                </button>
              </div>
            </div>
            <pre className="max-h-72 overflow-auto rounded-xl border border-gray-200 bg-gray-950 p-3 font-mono text-[11px] text-emerald-300 dark:border-gray-800">
              {formattedPayload}
            </pre>
          </div>
        </div>
      )}
    </ModalShell>
  );
};

export default AlertDetailModal;
