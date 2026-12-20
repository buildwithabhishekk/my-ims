import { ShieldAlert } from "lucide-react";
import { ErrorBanner, ModalShell } from "../../components/ui/Primitives";

const ConfirmApproveModal = ({
  isPending,
  error,
  onConfirm,
  onClose,
}: {
  isPending: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
}) => {
  return (
    <ModalShell
      title="Approve Postmortem & Close Incident"
      subtitle="Escalation-chain members only (P3). This action is atomic and irreversible."
      maxWidth="max-w-md"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold">Terminal Closure Warning</p>
            <p className="leading-relaxed">
              Approving this postmortem marks it as <strong>REVIEWED</strong>,
              transitions the incident to terminal <strong>CLOSED</strong>,
              locks further edits, and enqueues it for Knowledge Base indexing.
            </p>
          </div>
        </div>

        {Boolean(error) && (
          <ErrorBanner error={error} title="Approval rejected" />
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isPending}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
          >
            {isPending ? "Approving…" : "Approve & Close Incident"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export default ConfirmApproveModal;
