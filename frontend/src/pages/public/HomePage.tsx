import { Link } from "react-router";
import {
  Activity,
  ArrowRight,
  Clock,
  FileText,
  Shield,
  Sparkles,
} from "lucide-react";
import { useCurrentUser } from "../../auth/auth.api";

const FEATURES = [
  {
    Icon: Shield,
    title: "Authenticated Alert Intake",
    description:
      "HMAC-SHA256 raw-body verification, replay protection, deterministic deduplication, and service-scoped active incident grouping.",
  },
  {
    Icon: Clock,
    title: "Dual SLA & Escalation Engine",
    description:
      "Continuous UTC Response and Resolution clocks with 80% warnings and automatic 4-tier escalation policies (L1 → L2 → L3 → Fallback Admin).",
  },
  {
    Icon: Sparkles,
    title: "RAG Investigation Briefs",
    description:
      "Advisory AI grounded in server-verified evidence across runbooks, SOPs, architecture docs, reviewed postmortems, and exact alert history.",
  },
  {
    Icon: FileText,
    title: "Human-in-the-Loop Postmortems",
    description:
      "Async draft generation on resolution with structured editing, retry/manual fallback, and atomic incident closure on chain review.",
  },
];

const HomePage = () => {
  const { data: user } = useCurrentUser();

  return (
    <div className="relative overflow-hidden">
      <section className="relative border-b border-gray-200 bg-[#0A0F1A] text-white dark:border-gray-800">
        <div className="absolute inset-0">
          <img
            src="/background.png"
            alt=""
            className="h-full w-full object-cover object-center opacity-30"
          />
          <div className="absolute inset-0 bg-gradient-to-br from-[#0A0F1A]/95 via-[#0A0F1A]/80 to-emerald-950/60" />
        </div>

        <div className="relative z-10 mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <div className="max-w-3xl space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              Production Incident Command · Human-in-the-Loop AI
            </div>

            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
              Respond faster with one authoritative incident record.
            </h1>

            <p className="text-base leading-relaxed text-gray-300 sm:text-lg">
              IMS turns signed external alerts into team-isolated incidents with
              live SLA tracking, transactional audit timelines, RAG-grounded AI
              investigations, and reviewed postmortem closure.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                to={user ? "/dashboard" : "/login"}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-gray-950 shadow-lg shadow-emerald-500/20 transition-colors hover:bg-emerald-400"
              >
                {user ? "Open Operations Console" : "Sign In to Console"}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/support"
                className="inline-flex items-center gap-2 rounded-xl border border-gray-700 bg-gray-900/70 px-5 py-3 text-sm font-semibold text-gray-200 transition-colors hover:border-amber-500/50 hover:text-white"
              >
                Workflow &amp; API Reference
              </Link>
            </div>
          </div>

          <div className="mt-14 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              "1. OPEN",
              "2. ACKNOWLEDGED",
              "3. MITIGATING",
              "4. RESOLVED",
              "5. CLOSED",
            ].map((stage, idx) => (
              <div
                key={stage}
                className="flex items-center gap-2 rounded-xl border border-gray-800 bg-gray-900/80 px-3.5 py-2.5 text-xs font-semibold"
              >
                <Activity
                  className={`h-3.5 w-3.5 shrink-0 ${
                    idx === 4
                      ? "text-emerald-400"
                      : idx === 0
                        ? "text-amber-400"
                        : "text-emerald-500/80"
                  }`}
                />
                <span className="truncate text-gray-200">{stage}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="mb-10 max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
            Engineered for high-stakes operational clarity
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            Every state change is row-locked and committed atomically with its
            audit event and outbox job. AI remains strictly advisory.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {FEATURES.map(({ Icon, title, description }) => (
            <div
              key={title}
              className="rounded-2xl border border-gray-200 bg-white p-6 shadow-xs transition-colors hover:border-emerald-500/40 dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-gray-50">
                {title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
                {description}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default HomePage;
