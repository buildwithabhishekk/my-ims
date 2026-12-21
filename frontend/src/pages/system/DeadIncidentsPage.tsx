import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  RefreshCw,
  RotateCcw,
  Terminal,
} from "lucide-react";
import { api } from "../../lib/api";
import { ErrorBanner } from "../../components/ui/Primitives";

interface DeadLetterIncidentJob {
  id: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  executionAttemptCount: number;
  errorClass: string | null;
  lastError: string | null;
  createdAt: string;
}

const JOB_CATEGORIES = [
  { id: "ALL", label: "All Dead Incident Jobs" },
  { id: "AI_TRIAGE_REQUESTED", label: "AI Triage" },
  { id: "SLA_EVALUATION_REQUESTED", label: "SLA / Escalation" },
  { id: "POSTMORTEM_GENERATION_REQUESTED", label: "Postmortem Generation" },
  { id: "INVESTIGATION_REQUESTED", label: "AI Investigation" },
  { id: "KNOWLEDGE_POSTMORTEM_UPSERT", label: "Knowledge Sync" },
] as const;

const SQL_INSPECT_QUERY = `SELECT id, "eventType", "aggregateType", "aggregateId", "executionAttemptCount", "errorClass", "lastError", "createdAt"
FROM "OutboxEvent"
WHERE status = 'DEAD_LETTER'
  AND "eventType" <> 'NOTIFICATION_REQUESTED'
ORDER BY "createdAt" DESC
LIMIT 50;`;

const DeadIncidentsPage = () => {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<string>("ALL");
  const [redriveId, setRedriveId] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [redrivenId, setRedrivenId] = useState<string | null>(null);

  const dlqQuery = useQuery({
    queryKey: ["system", "dead-incidents", category],
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: DeadLetterIncidentJob[] }>(
        "/system/dead-letters/incidents",
        {
          params: category === "ALL" ? undefined : { eventType: category },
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
      queryClient.invalidateQueries({ queryKey: ["system", "dead-incidents"] });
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
            <Terminal className="h-5 w-5 text-amber-500" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Dead-Lettered Incident Pipeline Jobs
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Monitors exhausted asynchronous jobs across incident creation,
            triage, SLA escalation, postmortem drafting, AI investigations, and
            knowledge-base indexing.
          </p>
        </div>

        <button
          type="button"
          onClick={() => dlqQuery.refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Queue
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900">
        {JOB_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              category === cat.id
                ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-gray-950"
                : "border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300"
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {redrivenId && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-200">
          Re-queued outbox event <code className="font-mono">{redrivenId}</code>{" "}
          to <code className="font-mono">PENDING</code> for worker relay.
        </div>
      )}

      {redriveMutation.isError && (
        <ErrorBanner
          error={redriveMutation.error}
          title="Failed to redrive outbox event"
        />
      )}

      {dlqQuery.isError && (
        <ErrorBanner
          error={dlqQuery.error}
          title="Failed to load dead-lettered incident jobs"
          onRetry={() => dlqQuery.refetch()}
        />
      )}

      {!dlqQuery.isError && !dlqQuery.isPending && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          {items.length === 0 ? (
            <p className="py-8 text-center text-xs text-emerald-700 dark:text-emerald-400">
              Zero dead-lettered incident pipeline jobs in this category.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800">
                    <th className="py-2 pr-3 font-semibold">Outbox Event ID</th>
                    <th className="px-3 py-2 font-semibold">Event Type</th>
                    <th className="px-3 py-2 font-semibold">Aggregate</th>
                    <th className="px-3 py-2 font-semibold">Attempts</th>
                    <th className="px-3 py-2 font-semibold">Failure</th>
                    <th className="py-2 pl-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        {item.id}
                      </td>
                      <td className="px-3 py-2.5 font-semibold">
                        {item.eventType}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-gray-500">
                        {item.aggregateType}:{item.aggregateId.slice(0, 8)}…
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {item.executionAttemptCount}
                      </td>
                      <td className="px-3 py-2.5 text-red-600 dark:text-red-400">
                        {item.errorClass ?? "EXHAUSTED"}
                        {item.lastError ? ` — ${item.lastError}` : ""}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <button
                          type="button"
                          disabled={redriveMutation.isPending}
                          onClick={() => redriveMutation.mutate(item.id)}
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
              Redrive Dead-Lettered Outbox Event
            </h2>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Returns the dead-lettered <code className="font-mono">OutboxEvent</code>{" "}
            to <code className="font-mono">PENDING</code> so the relay republishes
            it safely (all consumers are idempotent).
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

export default DeadIncidentsPage;
