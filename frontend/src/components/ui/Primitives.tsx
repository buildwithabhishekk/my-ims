import type { ReactNode } from "react";
import {
  CircleAlert,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  X,
} from "lucide-react";
import type {
  IncidentStatus,
  Severity,
  SlaState,
} from "../../features/incidents.types";
import type { AccountStatus } from "../../features/identity.types";
import type { userRole } from "../../auth/auth.api";
import { formatRoleLabel } from "../../auth/permissions";
import { ApiClientError } from "../../lib/api";

const SEVERITY_CLASSES: Record<Severity, string> = {
  P0: "border-red-300 bg-red-100 text-red-800 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-300",
  P1: "border-orange-300 bg-orange-100 text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300",
  P2: "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300",
  P3: "border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300",
};

const STATUS_CLASSES: Record<IncidentStatus, string> = {
  OPEN: "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300",
  ACKNOWLEDGED:
    "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300",
  MITIGATING:
    "border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300",
  RESOLVED:
    "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
  CLOSED:
    "border-gray-300 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300",
};

const SLA_CLASSES: Record<SlaState, string> = {
  ON_TRACK:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  WARNING:
    "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  BREACHED: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300",
  MET: "bg-emerald-600 text-white dark:bg-emerald-500/25 dark:text-emerald-200",
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold tracking-wide ${SEVERITY_CLASSES[severity]}`}
    >
      {severity}
    </span>
  );
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${STATUS_CLASSES[status]}`}
    >
      {status}
    </span>
  );
}

export function SlaStateBadge({
  state,
  label,
}: {
  state: SlaState;
  label?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${SLA_CLASSES[state]}`}
    >
      {label ? `${label}: ` : ""}
      {state === "WARNING" ? "WARNING (≥80%)" : state.replace("_", " ")}
    </span>
  );
}

export function AccountStatusBadge({ status }: { status: AccountStatus }) {
  const active = status === "ACTIVE";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        active
          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
          : "bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-400"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${active ? "bg-emerald-600 dark:bg-emerald-400" : "bg-gray-500"}`}
      />
      {status}
    </span>
  );
}

export function RoleBadge({ role }: { role: userRole }) {
  const styles: Record<userRole, string> = {
    ADMIN:
      "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300",
    TEAM_LEAD:
      "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
    ENGINEER:
      "border-gray-300 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${styles[role]}`}
    >
      {formatRoleLabel(role)}
    </span>
  );
}

export function ErrorBanner({
  error,
  title = "Request failed",
  onRetry,
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
}) {
  const apiErr = error instanceof ApiClientError ? error : null;
  const message =
    apiErr?.message ??
    (error instanceof Error ? error.message : "An unexpected error occurred");

  return (
    <div
      role="alert"
      className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-200"
    >
      <div className="flex items-start gap-2.5">
        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{title}</span>
            {apiErr?.code && (
              <span className="rounded bg-red-200/70 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-red-900 dark:bg-red-500/20 dark:text-red-200">
                {apiErr.code}
              </span>
            )}
            {apiErr?.retryAfterSeconds && (
              <span className="rounded bg-amber-200/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 dark:bg-amber-500/25 dark:text-amber-200">
                Retry after {apiErr.retryAfterSeconds}s
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed opacity-90">{message}</p>
          {apiErr?.requestId && (
            <p className="font-mono text-[11px] opacity-70">
              Request ID: {apiErr.requestId}
            </p>
          )}
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function NoTeamBanner() {
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-100">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">
            No Team Assigned (403 INVALID_ACTION)
          </h2>
          <p className="text-xs leading-relaxed text-amber-900/85 dark:text-amber-200/85">
            Your account currently has{" "}
            <code className="rounded bg-amber-200/60 px-1 py-0.5 font-mono dark:bg-amber-500/20">
              teamId = null
            </code>
            . Incident feeds, postmortems, investigations, and own-team views
            require an active team assignment. Ask an Admin to assign your user
            to a team, then sign in again so your access token includes the new{" "}
            <code className="rounded bg-amber-200/60 px-1 py-0.5 font-mono dark:bg-amber-500/20">
              teamId
            </code>{" "}
            claim.
          </p>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center dark:border-gray-700/80 dark:bg-gray-900/60">
      <TriangleAlert className="mb-3 h-7 w-7 text-amber-500" />
      <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
        {title}
      </h3>
      <p className="mt-1 max-w-md text-xs text-gray-500 dark:text-gray-400">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ModalShell({
  title,
  subtitle,
  onClose,
  maxWidth = "max-w-lg",
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`max-h-[90vh] w-full ${maxWidth} overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-gray-800 dark:bg-gray-900`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-gray-200 pb-3 dark:border-gray-800">
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-gray-50">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function PaginationBar({
  offset,
  limit,
  itemCount,
  hasMore,
  isPlaceholderData = false,
  onPrev,
  onNext,
}: {
  offset: number;
  limit: number;
  itemCount: number;
  hasMore: boolean;
  isPlaceholderData?: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const from = itemCount === 0 ? 0 : offset + 1;
  const to = offset + itemCount;

  return (
    <div className="flex items-center justify-between border-t border-gray-200 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
      <span>
        Showing {from}–{to} (limit {limit})
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onPrev}
          disabled={offset === 0}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          ← Previous
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={isPlaceholderData || !hasMore}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          Next →
        </button>
      </div>
    </div>
  );
}
