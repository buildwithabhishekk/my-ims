import { Link, NavLink } from "react-router";
import { useCurrentUser } from "../auth/auth.api";
import { ThemeToggle } from "../theme/ThemeProvider";

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
    isActive
      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
      : "text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800/80 dark:hover:text-white"
  }`;

const Navbar = () => {
  const { data: user } = useCurrentUser();

  return (
    <header className="sticky top-0 z-30 border-b border-gray-200/80 bg-white/90 backdrop-blur-md dark:border-gray-800/80 dark:bg-[#0A0F1A]/90">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2.5">
            <img
              src="/logo.svg"
              alt="IMS Logo"
              className="h-9 w-9 rounded-lg shadow-xs"
            />
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight text-gray-900 dark:text-gray-50">
                IMS
              </span>
              <span className="block text-[10px] font-medium uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Incident Command
              </span>
            </div>
          </Link>

          <nav aria-label="Public navigation" className="hidden items-center gap-1 sm:flex">
            <NavLink to="/" end className={navLinkClass}>
              Overview
            </NavLink>
            <NavLink to="/support" className={navLinkClass}>
              Docs &amp; Support
            </NavLink>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <ThemeToggle compact />
          {user ? (
            <Link
              to="/dashboard"
              className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
            >
              Open Console
            </Link>
          ) : (
            <Link
              to="/login"
              className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
            >
              Sign In
            </Link>
          )}
        </div>
      </div>
    </header>
  );
};

export default Navbar;
