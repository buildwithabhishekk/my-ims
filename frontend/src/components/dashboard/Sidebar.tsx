import { useState } from "react";
import { NavLink } from "react-router";
import {
  BellDot,
  ChevronsRight,
  Handshake,
  Home,
  type LucideIcon,
  Settings,
  ShieldCogCorner,
  Siren,
  TriangleExclamationPoint,
  UserRoundGroup,
  Users,
} from "lucide-react";
import LogoutModal from "../../modals/logout/LogoutModal";
import LogoutAllModal from "../../modals/logout/LogoutAllModal";

const base =
  "relative flex h-11 w-full items-center rounded-md transition-all duration-200";

const idle = "text-gray-600 hover:bg-gray-50";

const active = "bg-blue-50 text-blue-700 shadow-sm border-1-2 border-blue-500";

type ItemProps = {
  to: string;
  Icon: LucideIcon;
  title: string;
  open: boolean;
  end?: boolean;
  notifs?: number;
};

const SidebarItem = ({ to, Icon, title, open, end, notifs }: ItemProps) => (
  <NavLink
    to={to}
    end={end}
    title={title}
    aria-label={title}
    className={({ isActive }) => `${base} ${isActive ? active : idle}`}
  >
    <span className="grid h-full w-12 place-content-center">
      <Icon className="h-4 w-4" />
    </span>
    {open && <span className="text-sm font-medium">{title}</span>}
    {!!notifs && open && (
      <span className="absolute right-3 flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-xs font-medium text-white">
        {notifs}
      </span>
    )}
  </NavLink>
);

const TitleSection = ({ open }: { open: boolean }) => {
  return (
    <div className="mb-6 border-b border-gray-200 pb-4 px-2">
      <div className="flex cursor-pointer items-center justify-between rounded-md p-2 transition-colors hover:bg-gray-50">
        <div className="flex items-center justify-around gap-3">
          <Logo />
          {open && (
            <div
              className={`transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`}
            >
              <div className="flex items-center gap-2">
                <span className="block text-sm font-semibold text-gray-900">
                  IMS
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const Logo = () => {
  return (
    <div className="grid size-10 shrink-0 place-content-center rounded-lg bg-linear-to-br from-blue-500 to-blue-600 shadow-sm">
      <img src="/logo.svg" />
    </div>
  );
};

const ToggleClose = ({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) => {
  return (
    <button
      onClick={() => setOpen(!open)}
      className="absolute bottom-0 left-0 right-0 border-t border-gray-200  transition-colors hover:bg-gray-50"
    >
      <div className="flex items-center p-3">
        <div className="grid size-10 place-content-center">
          <ChevronsRight
            className={`h-4 w-4 transition-transform duration-300 text-gray-500  ${
              open ? "rotate-180" : ""
            }`}
          />
        </div>
        
      </div>
    </button>
  );
};

const Sidebar = ({ isAdmin = false }: { isAdmin: boolean }) => {
  const [open, setOpen] = useState(true);
  const [openModal, setOpenModal] = useState<"logout" | "logoutAll" | null>(null);

  return (
    <nav
      aria-label="Main"
      className={`sticky top-0 h-screen shrink-0 border-r border-gray-200 bg-white p-2 pb-16 shadow-sm transition-all duration-300 ${
        open ? "w-50" : "w-12"
      }`}
    >
      <TitleSection open={open} />

      <div className="mb-6 space-y-1">
        <SidebarItem
          to="/dashboard"
          end
          Icon={Home}
          title="Dashboard"
          open={open}
        />
        <SidebarItem
          to="/dashboard/incidents"
          Icon={TriangleExclamationPoint}
          title="Incidents"
          open={open}
        />
        <SidebarItem
          to="/dashboard/account"
          Icon={Settings}
          title="Account"
          open={open}
        />

        {isAdmin && (
          <>
            <hr className="my-2 border-gray-200 " />
            <SidebarItem
              to="/system/users"
              Icon={Users}
              title="Users"
              open={open}
            />
            <SidebarItem
              to="/system/teams"
              Icon={UserRoundGroup}
              title="Teams"
              open={open}
            />
            <SidebarItem
              to="/system/services"
              Icon={ShieldCogCorner}
              title="Services"
              open={open}
            />
            <SidebarItem
              to="/system/policies"
              Icon={Handshake}
              title="Policies"
              open={open}
            />
            <SidebarItem
              to="/system/notifications"
              Icon={BellDot}
              title="Dead Notifications"
              open={open}
            />
            <SidebarItem
              to="/system/incidents"
              Icon={Siren}
              title="Dead Incidents"
              open={open}
            />
          </>
        )}
      </div>

      <div className="space-y-1 border-t border-gray-200 pt-8 mt-4 ">
        {open && (
          <div className="px-3 py-2 text-xs font-medium uppercase tracking-wide text-gray-500">
            Sign Out
          </div>
        )}
        <button
          type="button"
          onClick={() => setOpenModal("logout")}
          className="rounded border px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50"
        >
          Logout
        </button>
        <button
          type="button"
          onClick={() => setOpenModal("logoutAll")}
          className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          LogoutAll
        </button>
      </div>

      {openModal === "logout" && (
        <LogoutModal onClose={() => setOpenModal(null)}/>
      )}
      {openModal === "logoutAll" && (
        <LogoutAllModal onClose={() => setOpenModal(null)}/>
      )}
      <ToggleClose open={open} setOpen={setOpen} />
    </nav>
  );
};

export default Sidebar;
