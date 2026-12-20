import { Link } from "react-router";
import { ArrowLeft, TriangleAlert } from "lucide-react";

const NotFoundPage = () => {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F9FAFB] px-4 text-center text-gray-900 dark:bg-[#0A0F1A] dark:text-gray-100">
      <div className="max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-8 shadow-sm dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
          <TriangleAlert className="h-6 w-6" />
        </div>
        <p className="font-mono text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
          Error 404
        </p>
        <h1 className="text-xl font-bold">Page Not Found</h1>
        <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
          The page you requested does not exist or requires elevated permissions.
        </p>
        <div className="flex justify-center gap-2 pt-2">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Dashboard
          </Link>
          <Link
            to="/"
            className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
};

export default NotFoundPage;
