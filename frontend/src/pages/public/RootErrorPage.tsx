import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { ArrowLeft, CircleAlert } from "lucide-react";

const RootErrorPage = () => {
  const error = useRouteError();

  const isResponse = isRouteErrorResponse(error);
  const status = isResponse ? error.status : 500;
  const heading =
    status === 404
      ? "Page Not Found"
      : status === 403
        ? "Access Denied"
        : "Something went wrong";
  const detail = isResponse
    ? error.statusText || "The requested resource is unavailable."
    : error instanceof Error
      ? error.message
      : "An unexpected application error occurred.";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F9FAFB] px-4 text-center text-gray-900 dark:bg-[#0A0F1A] dark:text-gray-100">
      <div className="max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-8 shadow-sm dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-100 text-red-600 dark:bg-red-500/15 dark:text-red-400">
          <CircleAlert className="h-6 w-6" />
        </div>
        <p className="font-mono text-xs font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400">
          HTTP {status}
        </p>
        <h1 className="text-xl font-bold">{heading}</h1>
        <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
          {detail}
        </p>
        <div className="flex justify-center gap-2 pt-2">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
};

export default RootErrorPage;
