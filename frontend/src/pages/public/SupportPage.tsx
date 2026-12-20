import { BookOpen, Clock, Shield, Terminal, Webhook } from "lucide-react";

const SupportPage = () => {
  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-12 sm:px-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
          IMS Operations Guide &amp; Reference
        </h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          Reference for responders, Team Leads, Admins, and alert source
          integrations aligned with the IMS API contract.
        </p>
      </div>

      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-lg font-semibold">Role &amp; Access Boundaries</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800 dark:text-gray-400">
                <th className="py-2 pr-4 font-semibold">Capability</th>
                <th className="px-3 py-2 font-semibold">Engineer</th>
                <th className="px-3 py-2 font-semibold">Team Lead</th>
                <th className="px-3 py-2 font-semibold">Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {[
                ["View own team incidents, timeline & alerts", "Yes", "Yes", "Yes (own team)"],
                ["Acknowledge OPEN incident & add comments", "Yes", "Yes", "Yes"],
                ["Confirm / update severity", "Chain only (not OPEN)", "Chain only", "Chain only"],
                ["Assign / reassign / unassign incidents", "No", "Yes", "Yes"],
                ["Resolve MITIGATING incident", "Assignee only", "Yes", "Yes"],
                ["Approve / manual postmortem (closes incident)", "Chain only", "Chain only", "Chain only"],
                ["Request & inspect AI Investigations (3/min)", "Yes", "Yes", "Yes"],
                ["Manage Teams, Users, Services & Policies", "No", "Read own team", "Full CRUD"],
              ].map(([cap, eng, tl, adm]) => (
                <tr key={cap}>
                  <td className="py-2.5 pr-4 font-medium text-gray-800 dark:text-gray-200">{cap}</td>
                  <td className="px-3 py-2.5 text-gray-600 dark:text-gray-400">{eng}</td>
                  <td className="px-3 py-2.5 text-gray-600 dark:text-gray-400">{tl}</td>
                  <td className="px-3 py-2.5 font-medium text-emerald-700 dark:text-emerald-400">{adm}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-amber-500" />
            <h2 className="text-base font-semibold">SLA &amp; Escalation Rules</h2>
          </div>
          <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-gray-600 dark:text-gray-400">
            <li>Both Response and Resolution SLA clocks start at <code className="font-mono">incident.createdAt</code> (UTC).</li>
            <li>Severity changes apply the new severity&apos;s SLA thresholds immediately without resetting elapsed time.</li>
            <li>Warnings trigger at 80% elapsed window; response breaches escalate through L1 → L2 → L3 → Fallback Admin.</li>
            <li>Breaches never mutate incident status automatically.</li>
          </ul>
        </section>

        <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2">
            <Webhook className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-base font-semibold">Alert Webhook Contract (W1)</h2>
          </div>
          <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-400">
            Monitoring platforms deliver batches (1–100 alerts, ≤ 1 MB) to{" "}
            <code className="rounded bg-gray-100 px-1 py-0.5 font-mono dark:bg-gray-800">
              POST /api/v1/webhooks/alerts/:alertSourceId
            </code>{" "}
            signed with:
          </p>
          <pre className="overflow-x-auto rounded-xl bg-gray-950 p-3 font-mono text-[11px] text-emerald-300">
{`X-Timestamp: <unix-seconds> (±300s)
X-Signature: sha256=HMAC_SHA256(secret, "<timestamp>.<rawBody>")
Content-Type: application/json`}
          </pre>
        </section>
      </div>

      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2">
          <Terminal className="h-5 w-5 text-amber-500" />
          <h2 className="text-base font-semibold">Operator CLI Commands</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs dark:border-gray-800 dark:bg-gray-950">
            <div className="flex items-center gap-1.5 font-semibold text-gray-900 dark:text-gray-100">
              <BookOpen className="h-3.5 w-3.5 text-emerald-500" />
              Redrive Dead-Lettered Outbox Event
            </div>
            <code className="mt-2 block rounded bg-gray-900 p-2 font-mono text-[11px] text-emerald-300">
              npm run redrive:outbox -- --id &lt;outboxEventId&gt;
            </code>
          </div>
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs dark:border-gray-800 dark:bg-gray-950">
            <div className="flex items-center gap-1.5 font-semibold text-gray-900 dark:text-gray-100">
              <BookOpen className="h-3.5 w-3.5 text-amber-500" />
              Run Service AI Evaluation
            </div>
            <code className="mt-2 block rounded bg-gray-900 p-2 font-mono text-[11px] text-amber-300">
              npm run ai:evaluate -- --service &lt;serviceId&gt;
            </code>
          </div>
        </div>
      </section>
    </div>
  );
};

export default SupportPage;
