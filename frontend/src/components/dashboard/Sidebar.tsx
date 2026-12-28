import { useState } from "react";
import { NavLink } from "react-router";
import {
  BellOff,
  BookOpen,
  Building2,
  ChevronsRight,
  Home,
  LogOut,
  Server,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { User } from "../../auth/auth.api";
import { formatRoleLabel } from "../../auth/permissions";
import { ThemeToggle } from "../../theme/ThemeProvider";
import LogoutAllModal from "../../modals/logout/LogoutAllModal";
import LogoutModal from "../../modals/logout/LogoutModal";

const baseItem =
  "group relative flex h-10 w-full items-center rounded-lg transition-colors";

const idleItem =
  "text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800/80 dark:hover:text-gray-100";

const activeItem =
  "bg-emerald-50 text-emerald-800 font-semibold shadow-xs ring-1 ring-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30";

type ItemProps = {
  to: string;
  Icon: LucideIcon;
  title: string;
  open: boolean;
  end?: boolean;
  accent?: boolean;
};

const SidebarItem = ({ to, Icon, title, open, end, accent }: ItemProps) => (
  <NavLink
    to={to}
    end={end}
    title={title}
    aria-label={title}
    className={({ isActive }) => `${baseItem} ${isActive ? activeItem : idleItem}`}
  >
    <span className="grid h-full w-11 shrink-0 place-content-center">
      <Icon
        className={`h-4 w-4 ${
          accent ? "text-amber-600 dark:text-amber-400" : ""
        }`}
      />
    </span>
    {open && <span className="truncate pr-2 text-sm">{title}</span>}
  </NavLink>
);

const Sidebar = ({ user }: { user: User | null | undefined }) => {
  const [open, setOpen] = useState(true);
  const [openModal, setOpenModal] = useState<"logout" | "logoutAll" | null>(
    null,
  );
  const isAdmin = user?.role === "ADMIN";

  return (
    <aside
      aria-label="Primary navigation"
      className={`sticky top-0 flex h-screen shrink-0 flex-col border-r border-gray-200 bg-white transition-all duration-200 dark:border-gray-800 dark:bg-gray-950 ${
        open ? "w-60" : "w-16"
      }`}
    >
      <div className="flex h-16 items-center justify-between border-b border-gray-200 px-2.5 dark:border-gray-800">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <img
            src="/logo.svg"
            alt="IMS"
            className="h-9 w-9 shrink-0 rounded-lg shadow-xs"
          />
          {open && (
            <div className="min-w-0">
              <span className="block truncate text-sm font-bold text-gray-900 dark:text-gray-50">
                IMS Console
              </span>
              <span className="block truncate text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                {user ? formatRoleLabel(user.role) : "Operations"}
              </span>
            </div>
          )}
        </div>
        {open && <ThemeToggle compact />}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-2 py-4">
        <div className="space-y-1">
          {open && (
            <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
              Operations
            </div>
          )}
          <SidebarItem
            to="/dashboard"
            end
            Icon={Home}
            title="Dashboard"
            open={open}
          />
          <SidebarItem
            to="/dashboard/incidents"
            Icon={TriangleAlert}
            title="Incidents"
            open={open}
          />
          <SidebarItem
            to="/dashboard/investigations"
            Icon={Sparkles}
            title="AI Investigations"
            open={open}
            accent
          />
          <SidebarItem
            to="/dashboard/team"
            Icon={Building2}
            title="Team & Services"
            open={open}
          />
          <SidebarItem
            to="/dashboard/account"
            Icon={Settings}
            title="Account"
            open={open}
          />
        </div>

        {isAdmin && (
          <div className="space-y-1 border-t border-gray-200 pt-4 dark:border-gray-800">
            {open && (
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Administration
              </div>
            )}
            <SidebarItem
              to="/system/teams"
              Icon={Building2}
              title="Teams"
              open={open}
            />
            <SidebarItem
              to="/system/users"
              Icon={Users}
              title="Users"
              open={open}
            />
            <SidebarItem
              to="/system/services"
              Icon={Server}
              title="Services"
              open={open}
            />
            <SidebarItem
              to="/system/policies"
              Icon={Shield}
              title="Escalation Policies"
              open={open}
            />
            <SidebarItem
              to="/system/knowledge"
              Icon={BookOpen}
              title="Knowledge Base"
              open={open}
            />
            <SidebarItem
              to="/system/notifications"
              Icon={BellOff}
              title="Dead Notifications"
              open={open}
              accent
            />
            <SidebarItem
              to="/system/incidents"
              Icon={Terminal}
              title="Dead Incidents"
              open={open}
              accent
            />
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-gray-200 p-2 dark:border-gray-800">
        {!open && (
          <div className="flex justify-center">
            <ThemeToggle compact />
          </div>
        )}

        <div className={`flex ${open ? "gap-1.5" : "flex-col items-center gap-1.5"}`}>
          <button
            type="button"
            title="Logout this device"
            onClick={() => setOpenModal("logout")}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {open && <span>Logout</span>}
          </button>
          {open && (
            <button
              type="button"
              title="Logout all sessions"
              onClick={() => setOpenModal("logoutAll")}
              className="inline-flex items-center justify-center rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-700 dark:bg-amber-500 dark:text-gray-950 dark:hover:bg-amber-400"
            >
              All
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "Collapse sidebar" : "Expand sidebar"}
          className="flex w-full items-center justify-center gap-2 rounded-lg py-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
        >
          <ChevronsRight
            className={`h-4 w-4 transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
          />
          {open && <span>Collapse</span>}
        </button>
      </div>

      {openModal === "logout" && (
        <LogoutModal onClose={() => setOpenModal(null)} />
      )}
      {openModal === "logoutAll" && (
        <LogoutAllModal onClose={() => setOpenModal(null)} />
      )}
    </aside>
  );
};

export default Sidebar;
