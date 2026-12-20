import { useState } from "react";
import { Building2, Server, Shield, Users } from "lucide-react";
import { useCurrentUser } from "../../auth/auth.api";
import { hasAssignedTeam, isTeamLeadOrAdmin } from "../../auth/permissions";
import { useTeam, useTeamUsers } from "../../features/identity.api";
import { useEscalationPolicy, useServices } from "../../features/services.api";
import {
  AccountStatusBadge,
  ErrorBanner,
  NoTeamBanner,
  RoleBadge,
  SeverityBadge,
} from "../../components/ui/Primitives";

const TeamWorkspacePage = () => {
  const { data: user } = useCurrentUser();
  const teamAssigned = hasAssignedTeam(user);
  const canReadRoster = isTeamLeadOrAdmin(user);

  const teamQuery = useTeam(user?.teamId);
  const servicesQuery = useServices(
    { limit: 50, teamId: user?.teamId },
    teamAssigned,
  );
  const usersQuery = useTeamUsers(
    user?.teamId,
    { limit: 50 },
    teamAssigned && canReadRoster,
  );

  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(
    null,
  );
  const services = servicesQuery.data?.data ?? [];
  const activeService =
    services.find((s) => s.id === selectedServiceId) ?? services[0];

  const policyQuery = useEscalationPolicy(
    activeService?.id,
    activeService?.escalationPolicyId,
    Boolean(activeService) && canReadRoster,
  );

  const usersById = new Map(
    (usersQuery.data?.data ?? []).map((u) => [u.id, u.name]),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
          Team &amp; Services
        </h1>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          Read-only view of your authorized team (T3), owned services (S2/S3),
          and for Team Leads / Admins: roster (U2) and escalation policies (S6).
        </p>
      </div>

      {!teamAssigned ? (
        <NoTeamBanner />
      ) : (
        <>
          {teamQuery.isError && (
            <ErrorBanner error={teamQuery.error} title="Failed to load team" />
          )}

          {teamQuery.data && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-gray-900 dark:text-gray-50">
                    {teamQuery.data.name}
                  </h2>
                  <p className="font-mono text-[11px] text-gray-500 dark:text-gray-400">
                    Team ID: {teamQuery.data.id}
                  </p>
                </div>
              </div>
              <AccountStatusBadge status={teamQuery.data.status} />
            </div>
          )}

          <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-semibold">
                Team Services &amp; SLA Targets ({services.length})
              </h2>
            </div>

            {servicesQuery.isError && (
              <ErrorBanner
                error={servicesQuery.error}
                title="Failed to load services"
              />
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800 dark:text-gray-400">
                    <th className="py-2 pr-3 font-semibold">Service</th>
                    <th className="px-3 py-2 font-semibold">Default</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 font-semibold">P0 (Resp/Res)</th>
                    <th className="px-3 py-2 font-semibold">P1 (Resp/Res)</th>
                    <th className="px-3 py-2 font-semibold">P2 (Resp/Res)</th>
                    <th className="px-3 py-2 font-semibold">P3 (Resp/Res)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {services.map((svc) => (
                    <tr
                      key={svc.id}
                      onClick={() => setSelectedServiceId(svc.id)}
                      className={`cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50 ${
                        activeService?.id === svc.id
                          ? "bg-emerald-50/50 dark:bg-emerald-500/10"
                          : ""
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-semibold text-gray-900 dark:text-gray-100">
                        {svc.name}
                      </td>
                      <td className="px-3 py-2.5">
                        <SeverityBadge severity={svc.defaultSeverity} />
                      </td>
                      <td className="px-3 py-2.5">
                        <AccountStatusBadge status={svc.status} />
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {svc.P0ResponseSlaMinutes}m / {svc.P0ResolutionSlaMinutes}m
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {svc.P1ResponseSlaMinutes}m / {svc.P1ResolutionSlaMinutes}m
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {svc.P2ResponseSlaMinutes}m / {svc.P2ResolutionSlaMinutes}m
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {svc.P3ResponseSlaMinutes}m / {svc.P3ResolutionSlaMinutes}m
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {canReadRoster && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-amber-500" />
                  <h2 className="text-sm font-semibold">
                    Escalation Policy{activeService ? `: ${activeService.name}` : ""}
                  </h2>
                </div>

                {policyQuery.isError ? (
                  <ErrorBanner
                    error={policyQuery.error}
                    title="Could not load policy"
                  />
                ) : policyQuery.data ? (
                  <ol className="space-y-2 text-xs">
                    {[
                      ["Level 1 (Engineer)", policyQuery.data.level1],
                      ["Level 2 (Engineer)", policyQuery.data.level2],
                      ["Level 3 (Team Lead)", policyQuery.data.level3],
                      ["Fallback Admin", policyQuery.data.fallbackAdmin],
                    ].map(([tier, uid]) => (
                      <li
                        key={tier}
                        className="flex items-center justify-between rounded-lg border border-gray-200 p-2.5 dark:border-gray-800"
                      >
                        <span className="font-semibold text-gray-700 dark:text-gray-300">
                          {tier}
                        </span>
                        <span className="font-mono text-gray-900 dark:text-emerald-300">
                          {usersById.get(uid) ?? uid}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-gray-500">
                    Select a service above to inspect its escalation policy.
                  </p>
                )}
              </section>

              <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-gray-900">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-sm font-semibold">
                    Team Roster ({usersQuery.data?.data.length ?? 0})
                  </h2>
                </div>

                {usersQuery.isError ? (
                  <ErrorBanner
                    error={usersQuery.error}
                    title="Could not load team users"
                  />
                ) : (
                  <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
                    {(usersQuery.data?.data ?? []).map((member) => (
                      <div
                        key={member.id}
                        className="flex items-center justify-between gap-2 p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-gray-900 dark:text-gray-100">
                            {member.name}
                          </p>
                          <p className="truncate text-[11px] text-gray-500">
                            {member.email}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <RoleBadge role={member.role} />
                          <AccountStatusBadge status={member.status} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default TeamWorkspacePage;
