import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BellOff,
  Check,
  Copy,
  RefreshCw,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { api } from "../../lib/api";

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
  const [eventFilter, setEventFilter] = useState<string>("ALL");
  const [redriveId, setRedriveId] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const isEndpointUnexposed = dlqQuery.isError && dlqQuery.error.status === 404;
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
            outbox jobs whose SendGrid delivery retries (5 attempts with
            exponential backoff) were exhausted.
          </p>
        </div>

        <button
          type="button"
          onClick={() => dlqQuery.refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Check Queue
        </button>
      </div>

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
                          onClick={() => setRedriveId(item.outboxEventId)}
                          className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                        >
                          Prepare Redrive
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

      {isEndpointUnexposed && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <p className="font-semibold">
                Live HTTP DLQ Endpoint Not Yet Exposed (PostgreSQL + Operator CLI Mode)
              </p>
              <p className="leading-relaxed">
                Per <code className="font-mono">API.md §2</code>, dead-lettered{" "}
                <code className="font-mono">OutboxEvent</code> and{" "}
                <code className="font-mono">Notification</code> records are
                stored durably in PostgreSQL and re-driven via the operator CLI.
                This table will automatically populate once{" "}
                <code className="font-mono">
                  GET /api/v1/system/dead-letters/notifications
                </code>{" "}
                is mounted on the backend.
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold">
              Operator Redrive Command Builder
            </h2>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Paste a dead-lettered <code className="font-mono">OutboxEvent.id</code>{" "}
            to return it to <code className="font-mono">PENDING</code> for relay
            publication to the <code className="font-mono">notifications</code>{" "}
            BullMQ queue.
          </p>
          <input
            type="text"
            value={redriveId}
            onChange={(e) => setRedriveId(e.target.value)}
            placeholder="Paste OutboxEvent UUID…"
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs dark:border-gray-700 dark:bg-gray-950"
          />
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
                  <Copy className="h-3 w-3" /> Copy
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
