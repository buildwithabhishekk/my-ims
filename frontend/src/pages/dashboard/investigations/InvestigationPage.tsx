import { useState } from "react";
import { Link, useParams } from "react-router";
import { Sparkles } from "lucide-react";
import { useCurrentUser } from "../../../auth/auth.api";
import { hasAssignedTeam } from "../../../auth/permissions";
import { useIncidentsFeed } from "../../../features/incidents.api";
import InvestigationPanel from "../../../components/investigations/InvestigationPanel";
import {
  EmptyState,
  ErrorBanner,
  NoTeamBanner,
} from "../../../components/ui/Primitives";

const InvestigationPage = () => {
  const { incidentId: routeIncidentId } = useParams();
  const { data: user } = useCurrentUser();
  const teamAssigned = hasAssignedTeam(user);

  const feedQuery = useIncidentsFeed(
    { limit: 30, orderBy: "createdAt", sort: "desc" },
    teamAssigned && !routeIncidentId,
  );
  const incidents = feedQuery.data?.pages.flatMap((p) => p.data) ?? [];

  const [pickedIncidentId, setPickedIncidentId] = useState<string>("");
  const activeIncidentId =
    routeIncidentId || pickedIncidentId || incidents[0]?.id || "";

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          {routeIncidentId && (
            <Link
              to={`/dashboard/incidents/${routeIncidentId}`}
              className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
            >
              ← Back to Incident
            </Link>
          )}
          <div className="mt-1 flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-amber-500" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              AI Investigations
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Evidence-grounded advisory briefs spanning runbooks, SOPs,
            architecture docs, reviewed postmortems, and exact alert history.
          </p>
        </div>

        {!routeIncidentId && incidents.length > 0 && (
          <div className="flex items-center gap-2">
            <label
              htmlFor="inv-incident-select"
              className="text-xs font-semibold text-gray-600 dark:text-gray-400"
            >
              Incident:
            </label>
            <select
              id="inv-incident-select"
              value={activeIncidentId}
              onChange={(e) => setPickedIncidentId(e.target.value)}
              className="max-w-xs rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  [{inc.severity}] {inc.title} ({inc.status})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {!teamAssigned ? (
        <NoTeamBanner />
      ) : !routeIncidentId && feedQuery.isError ? (
        <ErrorBanner
          error={feedQuery.error}
          title="Failed to load team incidents"
          onRetry={() => feedQuery.refetch()}
        />
      ) : !routeIncidentId && feedQuery.isPending ? (
        <div className="h-40 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : !activeIncidentId ? (
        <EmptyState
          title="No incidents available"
          description="Once an incident exists for your team, select it here to request or inspect AI investigation briefs."
        />
      ) : (
        <InvestigationPanel incidentId={activeIncidentId} />
      )}
    </div>
  );
};

export default InvestigationPage;
