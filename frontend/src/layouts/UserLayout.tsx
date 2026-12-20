import { Outlet } from "react-router";
import { useCurrentUser } from "../auth/auth.api";
import Sidebar from "../components/dashboard/Sidebar";
import { RoleBadge } from "../components/ui/Primitives";
import Footer from "./Footer";

const UserLayout = () => {
  const { data: user } = useCurrentUser();

  return (
    <div className="flex min-h-screen w-full bg-[#F9FAFB] text-gray-900 dark:bg-[#0A0F1A] dark:text-gray-100">
      <Sidebar user={user} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-gray-200 bg-white/90 px-6 backdrop-blur-md dark:border-gray-800 dark:bg-[#0A0F1A]/90">
          <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span className="font-medium text-gray-700 dark:text-gray-200">
              Incident Management System
            </span>
            {user?.teamId ? (
              <span className="hidden rounded bg-gray-100 px-2 py-0.5 font-mono text-[11px] text-gray-600 sm:inline dark:bg-gray-800 dark:text-gray-300">
                Team: {user.teamId.slice(0, 8)}…
              </span>
            ) : (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                No Team Assigned
              </span>
            )}
          </div>

          {user && (
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-gray-600 sm:inline dark:text-gray-300">
                {user.email}
              </span>
              <RoleBadge role={user.role} />
            </div>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
        <Footer/>
      </div>
    </div>
  );
};

export default UserLayout;
