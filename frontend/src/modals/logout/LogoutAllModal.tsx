import { useLogoutAll } from "../../auth/auth.api";
import { ModalShell } from "../../components/ui/Primitives";

const LogoutAllModal = ({ onClose }: { onClose: () => void }) => {
  const logoutAll = useLogoutAll();

  return (
    <ModalShell
      title="Log out of all devices"
      subtitle="Revokes every active session for your account across all devices."
      maxWidth="max-w-sm"
      onClose={onClose}
    >
      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => logoutAll.mutate()}
          disabled={logoutAll.isPending}
          className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 dark:bg-amber-500 dark:text-gray-950 dark:hover:bg-amber-400"
        >
          {logoutAll.isPending ? "Revoking…" : "Revoke All Sessions"}
        </button>
      </div>
    </ModalShell>
  );
};

export default LogoutAllModal;
