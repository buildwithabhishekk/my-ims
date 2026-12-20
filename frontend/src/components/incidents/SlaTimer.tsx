import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type {
  SlaClock,
  SlaState,
  SlaStatus,
} from "../../features/incidents.types";
import { SlaStateBadge } from "../ui/Primitives";

function formatDuration(ms: number): string {
  const totalSec = Math.floor(Math.abs(ms) / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

const BAR_STYLES: Record<SlaState, string> = {
  ON_TRACK: "bg-emerald-500",
  WARNING: "bg-amber-500",
  BREACHED: "bg-red-600",
  MET: "bg-emerald-600",
};

function SlaCard({
  label,
  clock,
  now,
}: {
  label: string;
  clock: SlaClock;
  now: number;
}) {
  const thresholdMs = Math.max(1, clock.thresholdMinutes * 60_000);
  const remainingMs = new Date(clock.deadlineAt).getTime() - now;
  const elapsedPct = Math.min(
    100,
    Math.max(0, Math.round(((thresholdMs - remainingMs) / thresholdMs) * 100)),
  );

  const effectiveState: SlaState =
    clock.state === "MET"
      ? "MET"
      : remainingMs <= 0
        ? "BREACHED"
        : elapsedPct >= 80
          ? "WARNING"
          : clock.state;

  return (
    <div className="space-y-2.5 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          <Clock className="h-3.5 w-3.5" />
          {label} · {clock.thresholdMinutes}m
        </span>
        <SlaStateBadge state={effectiveState} />
      </div>

      <div className="font-mono text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
        {effectiveState === "MET" && clock.metAt
          ? `Met at ${new Date(clock.metAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}`
          : remainingMs > 0
            ? `${formatDuration(remainingMs)} remaining`
            : `Breached by ${formatDuration(remainingMs)}`}
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
        <div
          className={`h-full transition-all duration-500 ${BAR_STYLES[effectiveState]}`}
          style={{ width: `${effectiveState === "MET" ? 100 : elapsedPct}%` }}
        />
      </div>
    </div>
  );
}

const SlaTimer = ({ sla }: { sla: SlaStatus }) => {
  const [now, setNow] = useState(() => Date.now());
  const needsTick =
    sla.response.state !== "MET" || sla.resolution.state !== "MET";

  useEffect(() => {
    if (!needsTick) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [needsTick]);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <SlaCard
        label={`Response SLA (${sla.applicableSeverity})`}
        clock={sla.response}
        now={now}
      />
      <SlaCard
        label={`Resolution SLA (${sla.applicableSeverity})`}
        clock={sla.resolution}
        now={now}
      />
    </div>
  );
};

export default SlaTimer;
