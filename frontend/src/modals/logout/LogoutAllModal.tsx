import { useLogoutAll } from "../../auth/auth.api";


const LogoutAllModal = ({ onClose }: { onClose: () => void }) => {
  const logoutAll = useLogoutAll();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-4 rounded-lg bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Logout from all devices</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col items-center">
          <h3> Confirm logout</h3>
          <div className="flex justify-center items-center">
            <button
              type="button"
              onClick={() => logoutAll.mutate()}
              disabled={logoutAll.isPending}
              className="rounded bg-blue-600 x-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              Yes
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded border px-3 py-1.5 text-sm hover:bg-gray-50"
            >
              No
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LogoutAllModal