import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellOff,
  Check,
  CircleCheck,
  Clock,
  Copy,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { api } from "../../lib/api";
import { useNotificationCircuitStatus } from "../../features/system.api";
import { ErrorBanner } from "../../components/ui/Primitives";

interface DeadLetterNotificationItem {
  id: string;
  outboxEventId: string;
  eventType: string;
  incidentId: string | null;
  recipients: string[];
  attemptCount: number;
  errorClass: string | null;
  lastError: string | null;
  createdAt: string;
}

const NOTIFICATION_EVENT_FILTERS = [
  "ALL",
  "INCIDENT_CREATED",
  "SEVERITY_AUTO_ESCALATED",
  "SEVERITY_UPGRADE_SUGGESTED",
  "ASSIGNED",
  "SLA_WARNING",
  "ESCALATED_L1",
  "RESOLVED",
  "AI_INVESTIGATION_COMPLETED",
  "INVESTIGATION_REQUEST_BLOCKED",
] as const;

const SQL_INSPECT_QUERY = `SELECT oe.id AS outbox_event_id, oe."eventType", oe."executionAttemptCount", oe."errorClass", oe."lastError", oe."createdAt", n."incidentId", n."deliveryStatus"
FROM "OutboxEvent" oe
LEFT JOIN "Notification" n ON n.id = oe."aggregateId"
WHERE oe.status = 'DEAD_LETTER'
  AND oe."eventType" = 'NOTIFICATION_REQUESTED'
ORDER BY oe."createdAt" DESC
LIMIT 50;`;

const DeadNotificationsPage = () => {
  const queryClient = useQueryClient();
  const [eventFilter, setEventFilter] = useState<string>("ALL");
  const [redriveId, setRedriveId] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [redrivenId, setRedrivenId] = useState<string | null>(null);

  const circuitQuery = useNotificationCircuitStatus();

  const dlqQuery = useQuery({
    queryKey: ["system", "dead-notifications", eventFilter],
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: DeadLetterNotificationItem[] }>(
        "/system/dead-letters/notifications",
        {
          params: eventFilter === "ALL" ? undefined : { eventType: eventFilter },
          signal,
        },
      );
      return res.data.data;
    },
    retry: false,
  });

  const redriveMutation = useMutation({
    mutationFn: async (outboxEventId: string) => {
      const res = await api.post<{ data: { id: string; status: string } }>(
        `/system/dead-letters/${encodeURIComponent(outboxEventId)}/redrive`,
      );
      return res.data.data;
    },
    onSuccess: (result) => {
      setRedrivenId(result.id);
      setRedriveId("");
      queryClient.invalidateQueries({
        queryKey: ["system", "dead-notifications"],
      });
    },
  });

  const items = dlqQuery.data ?? [];
  const redriveCommand = `npm run redrive:outbox -- --id ${redriveId.trim() || "<outboxEventId>"}`;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BellOff className="h-5 w-5 text-amber-500" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Dead-Lettered Notifications
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Tracks <code className="font-mono">NOTIFICATION_REQUESTED</code>{" "}
            outbox jobs whose email delivery retries (5 attempts with
            exponential backoff via Resend) were exhausted.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            dlqQuery.refetch();
            circuitQuery.refetch();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Queue
        </button>
      </div>

      {circuitQuery.data && circuitQuery.data.status === "OPEN" && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 text-xs text-red-900 dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">
                  Email Provider Circuit Breaker: OPEN
                </span>
                {circuitQuery.data.reason && (
                  <span className="rounded bg-red-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-900 dark:bg-red-500/25 dark:text-red-100">
                    {circuitQuery.data.reason}
                  </span>
                )}
                <span className="font-mono text-[10px] opacity-80">
                  Trips: {circuitQuery.data.consecutiveTrips}
                </span>
              </div>
              <p className="leading-relaxed">
                Outbound notifications via Resend are temporarily paused and kept{" "}
                <code className="font-mono">REQUESTED</code> to prevent a DLQ
                flood.
                {circuitQuery.data.openUntil
                  ? ` Next recovery probe scheduled at ${new Date(circuitQuery.data.openUntil).toLocaleString()}.`
                  : ""}
              </p>
              {circuitQuery.data.openedAt && (
                <p className="font-mono text-[10px] opacity-75">
                  Opened: {new Date(circuitQuery.data.openedAt).toLocaleString()}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {circuitQuery.data && circuitQuery.data.status === "HALF_OPEN" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-0.5">
            <p className="font-bold">
              Email Provider Circuit Breaker: HALF-OPEN (Probing Recovery)
            </p>
            <p>
              One worker replica is probing Resend connectivity before resuming
              queued deliveries (reason:{" "}
              <code className="font-mono">
                {circuitQuery.data.reason ?? "UNKNOWN"}
              </code>
              , trips: {circuitQuery.data.consecutiveTrips}).
            </p>
          </div>
        </div>
      )}

      {circuitQuery.data && circuitQuery.data.status === "CLOSED" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/25 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="font-semibold">
              Email Provider Circuit Breaker: CLOSED
            </span>
            <span className="text-emerald-800/80 dark:text-emerald-300/80">
              Resend deliveries operational.
            </span>
          </div>
          {circuitQuery.data.recentFailures > 0 && (
            <span className="rounded bg-amber-200/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
              Recent failures in window: {circuitQuery.data.recentFailures}
            </span>
          )}
        </div>
      )}

      {circuitQuery.isError && (
        <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-2 text-[11px] text-gray-500 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400">
          Circuit breaker telemetry unavailable ({circuitQuery.error.message}).
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900">
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
          Notification Type:
        </span>
        {NOTIFICATION_EVENT_FILTERS.map((evt) => (
          <button
            key={evt}
            type="button"
            onClick={() => setEventFilter(evt)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              eventFilter === evt
                ? "bg-amber-600 text-white dark:bg-amber-500 dark:text-gray-950"
                : "border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
            }`}
          >
            {evt.replaceAll("_", " ")}
          </button>
        ))}
      </div>

      {redrivenId && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-200">
          Re-queued notification outbox event{" "}
          <code className="font-mono">{redrivenId}</code> to{" "}
          <code className="font-mono">PENDING</code>.
        </div>
      )}

      {redriveMutation.isError && (
        <ErrorBanner
          error={redriveMutation.error}
          title="Failed to redrive notification event"
        />
      )}

      {dlqQuery.isError && (
        <ErrorBanner
          error={dlqQuery.error}
          title="Failed to load dead-lettered notifications"
          onRetry={() => dlqQuery.refetch()}
        />
      )}

      {!dlqQuery.isError && !dlqQuery.isPending && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          {items.length === 0 ? (
            <p className="py-8 text-center text-xs text-emerald-700 dark:text-emerald-400">
              No dead-lettered notification requests found.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800">
                    <th className="py-2 pr-3 font-semibold">Outbox Event</th>
                    <th className="px-3 py-2 font-semibold">Event Type</th>
                    <th className="px-3 py-2 font-semibold">Attempts</th>
                    <th className="px-3 py-2 font-semibold">Error</th>
                    <th className="py-2 pl-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        {item.outboxEventId}
                      </td>
                      <td className="px-3 py-2.5 font-semibold">
                        {item.eventType}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {item.attemptCount}
                      </td>
                      <td className="px-3 py-2.5 text-red-600 dark:text-red-400">
                        {item.errorClass ?? "DELIVERY_FAILED"}
                        {item.lastError ? ` — ${item.lastError}` : ""}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <button
                          type="button"
                          disabled={redriveMutation.isPending}
                          onClick={() =>
                            redriveMutation.mutate(item.outboxEventId)
                          }
                          className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Redrive
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold">
              Redrive Notification Outbox Event
            </h2>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Paste a dead-lettered <code className="font-mono">OutboxEvent.id</code>{" "}
            to return it to <code className="font-mono">PENDING</code> for relay
            publication to the <code className="font-mono">notifications</code>{" "}
            BullMQ queue.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={redriveId}
              onChange={(e) => setRedriveId(e.target.value)}
              placeholder="Paste OutboxEvent UUID…"
              className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs dark:border-gray-700 dark:bg-gray-950"
            />
            <button
              type="button"
              disabled={!redriveId.trim() || redriveMutation.isPending}
              onClick={() => redriveMutation.mutate(redriveId.trim())}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 dark:bg-emerald-500 dark:text-gray-950"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Redrive Now
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-gray-950 p-3 font-mono text-xs text-emerald-300">
            <code className="truncate">{redriveCommand}</code>
            <button
              type="button"
              onClick={() => copyText("cmd", redriveCommand)}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-gray-800 px-2 py-1 text-[11px] text-gray-200 hover:bg-gray-700"
            >
              {copiedKey === "cmd" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy CLI
                </>
              )}
            </button>
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              PostgreSQL Inspection Query
            </h2>
            <button
              type="button"
              onClick={() => copyText("sql", SQL_INSPECT_QUERY)}
              className="inline-flex items-center gap-1 rounded border border-gray-300 px-2 py-1 text-[11px] font-medium hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
            >
              {copiedKey === "sql" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-500" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy SQL
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-gray-950 p-3 font-mono text-[11px] text-amber-300">
            {SQL_INSPECT_QUERY}
          </pre>
        </section>
      </div>
    </div>
  );
};

export default DeadNotificationsPage;
