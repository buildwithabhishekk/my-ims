import { useEffect, useState } from "react";
import type {
  SlaClock,
  SlaState,
  SlaStatus,
} from "../../features/incidents.types";

function formatDuration(ms: number): string {
  const totalSec = Math.floor(Math.abs(ms) / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${secs}s`;
}

const BADGE_STYLES: Record<SlaState, string> = {
  ON_TRACK: "bg-green-500",
  WARNING: "bg-amber-500",
  BREACHED: "bg-red-600",
  MET: "bg-emerald-500",
};

const BAR_STYLES: Record<SlaState, string> = {
  ON_TRACK: "bg-green-500",
  WARNING: "bg-amber-500",
  BREACHED: "bg-red-600",
  MET: "bg-emerald-500",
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
  const thresholdMs = clock.thresholdMinutes * 60_000;
  const remainingMs = new Date(clock.deadlineAt).getTime() - now;
  const elapsedPct = Math.min(
    100,
    Math.max(0, Math.round(((thresholdMs - remainingMs) / thresholdMs) * 100)),
  );

  // Use backend state, with instant client-side 80% / breach visual between 15s polls
  const effectiveState: SlaState =
    clock.state === "MET"
      ? "MET"
      : remainingMs <= 0
        ? "BREACHED"
        : elapsedPct >= 80
          ? "WARNING"
          : clock.state;

  return (
    <div className="rounded border bg-white p-4 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          {label} ({clock.thresholdMinutes})
        </span>
        <span
          className={`rounded px-2 py-0.5 txt-xs font-semibold ${BADGE_STYLES[effectiveState]}`}
        >
          {effectiveState === "WARNING" ? "WARNING (≥80%)" : effectiveState}
        </span>
      </div>

      <div className="text-sm font-mono font-semibold text-gray-900">
        {effectiveState === "MET" && clock.metAt
          ? `Met at ${new Date(clock.metAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
          : remainingMs > 0
            ? `${formatDuration(remainingMs)} remaining`
            : `Breached by ${formatDuration(remainingMs)}`}
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
        <div
          className={`h-full transition-all ${BAR_STYLES[effectiveState]}`}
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
        label={`Response SLA: ${sla.applicableSeverity}`}
        clock={sla.response}
        now={now}
      />
      <SlaCard
        label={`Resolution SLA: ${sla.applicableSeverity}`}
        clock={sla.resolution}
        now={now}
      />
    </div>
  );
};

export default SlaTimer;
