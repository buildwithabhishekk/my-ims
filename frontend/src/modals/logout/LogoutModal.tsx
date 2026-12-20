import { useLogout } from "../../auth/auth.api";
import { ModalShell } from "../../components/ui/Primitives";

const LogoutModal = ({ onClose }: { onClose: () => void }) => {
  const logout = useLogout();

  return (
    <ModalShell
      title="Log out of this device"
      subtitle="Revokes your current refresh session and clears local cache (A3)."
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
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
        >
          {logout.isPending ? "Signing out…" : "Log out"}
        </button>
      </div>
    </ModalShell>
  );
};

export default LogoutModal;
