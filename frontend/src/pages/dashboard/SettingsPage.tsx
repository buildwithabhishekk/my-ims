import { useState } from "react";
import { LogOut, Palette, Shield, UserCheck } from "lucide-react";
import { useCurrentUser } from "../../auth/auth.api";
import { RoleBadge } from "../../components/ui/Primitives";
import LogoutAllModal from "../../modals/logout/LogoutAllModal";
import LogoutModal from "../../modals/logout/LogoutModal";
import { ThemeToggle } from "../../theme/ThemeProvider";

const SettingsPage = () => {
  const { data: user } = useCurrentUser();
  const [modal, setModal] = useState<"logout" | "logoutAll" | null>(null);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
          Account &amp; Preferences
        </h1>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          Active JWT claims, display theme, and session security controls.
        </p>
      </div>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold">Authenticated Identity</h2>
        </div>

        {user ? (
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
              <dt className="text-[10px] font-semibold uppercase text-gray-400">
                Email
              </dt>
              <dd className="mt-1 font-medium text-gray-900 dark:text-gray-100">
                {user.email}
              </dd>
            </div>
            <div className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
              <dt className="text-[10px] font-semibold uppercase text-gray-400">
                Role
              </dt>
              <dd className="mt-1">
                <RoleBadge role={user.role} />
              </dd>
            </div>
            <div className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
              <dt className="text-[10px] font-semibold uppercase text-gray-400">
                User ID
              </dt>
              <dd className="mt-1 break-all font-mono text-gray-700 dark:text-gray-300">
                {user.userId}
              </dd>
            </div>
            <div className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
              <dt className="text-[10px] font-semibold uppercase text-gray-400">
                Team ID
              </dt>
              <dd className="mt-1 break-all font-mono text-gray-700 dark:text-gray-300">
                {user.teamId ?? "Unassigned (teamId = null)"}
              </dd>
            </div>
            <div className="rounded-lg border border-gray-200 p-3 sm:col-span-2 dark:border-gray-800">
              <dt className="text-[10px] font-semibold uppercase text-gray-400">
                Current Session ID
              </dt>
              <dd className="mt-1 break-all font-mono text-gray-700 dark:text-gray-300">
                {user.sessionId}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-xs text-gray-500">Loading session claims…</p>
        )}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-start gap-2.5">
          <Palette className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold">Appearance</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Switch between Carbon Light, Carbon Dark, or OS preference.
            </p>
          </div>
        </div>
        <ThemeToggle />
      </section>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold">Session Security</h2>
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Refresh tokens rotate on every renewal and revoke all sessions
          automatically if token reuse is detected.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setModal("logout")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout This Device (A3)
          </button>
          <button
            type="button"
            onClick={() => setModal("logoutAll")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-gray-950 dark:hover:bg-amber-400"
          >
            <LogOut className="h-3.5 w-3.5" />
            Revoke All Sessions (A4)
          </button>
        </div>
      </section>

      {modal === "logout" && <LogoutModal onClose={() => setModal(null)} />}
      {modal === "logoutAll" && (
        <LogoutAllModal onClose={() => setModal(null)} />
      )}
    </div>
  );
};

export default SettingsPage;
