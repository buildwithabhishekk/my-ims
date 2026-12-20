import { useState, type FormEvent } from "react";
import { Save, Shield } from "lucide-react";
import { useTeamUsers } from "../../features/identity.api";
import {
  useEscalationPolicy,
  useServices,
  useUpdateEscalationPolicy,
} from "../../features/services.api";
import { EmptyState, ErrorBanner } from "../../components/ui/Primitives";

const PoliciesPage = () => {
  const servicesQuery = useServices({ limit: 50 });
  const services = servicesQuery.data?.data ?? [];

  const [selectedServiceId, setSelectedServiceId] = useState("");
  const activeService =
    services.find((s) => s.id === selectedServiceId) ?? services[0];

  const policyQuery = useEscalationPolicy(
    activeService?.id,
    activeService?.escalationPolicyId,
    Boolean(activeService),
  );

  const teamUsersQuery = useTeamUsers(
    activeService?.teamId,
    { status: "ACTIVE", limit: 50 },
    Boolean(activeService?.teamId),
  );
  const engineers = (teamUsersQuery.data?.data ?? []).filter(
    (u) => u.role === "ENGINEER",
  );
  const leads = (teamUsersQuery.data?.data ?? []).filter(
    (u) => u.role === "TEAM_LEAD",
  );

  const updateMutation = useUpdateEscalationPolicy();

  const [overrides, setOverrides] = useState<{
    level1?: string;
    level2?: string;
    level3?: string;
    fallbackAdmin?: string;
  }>({});
  const [savedNotice, setSavedNotice] = useState(false);

  const policy = policyQuery.data;
  const val = (k: keyof typeof overrides) => overrides[k] ?? policy?.[k] ?? "";

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!activeService || !policy) return;
    setSavedNotice(false);

    const payload: typeof overrides = {};
    if (overrides.level1 && overrides.level1 !== policy.level1)
      payload.level1 = overrides.level1;
    if (overrides.level2 && overrides.level2 !== policy.level2)
      payload.level2 = overrides.level2;
    if (overrides.level3 && overrides.level3 !== policy.level3)
      payload.level3 = overrides.level3;
    if (
      overrides.fallbackAdmin &&
      overrides.fallbackAdmin !== policy.fallbackAdmin
    )
      payload.fallbackAdmin = overrides.fallbackAdmin.trim();

    if (Object.keys(payload).length === 0) return;

    updateMutation.mutate(
      {
        serviceId: activeService.id,
        policyId: policy.id,
        payload,
      },
      {
        onSuccess: () => {
          setOverrides({});
          setSavedNotice(true);
        },
      },
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-amber-500" />
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
            Escalation Policies
          </h1>
        </div>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          Every service has exactly one 4-tier escalation policy (created inline
          by S1). Update responders below when no unresolved incidents are open
          (S6–S7).
        </p>
      </div>

      {services.length === 0 && !servicesQuery.isPending ? (
        <EmptyState
          title="No services found"
          description="Create a service first in Services Administration to configure its escalation policy."
        />
      ) : (
        <>
          <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
            <label className="mb-1.5 block text-xs font-semibold text-gray-600 dark:text-gray-400">
              Select Service
            </label>
            <select
              value={activeService?.id ?? ""}
              onChange={(e) => {
                setSelectedServiceId(e.target.value);
                setOverrides({});
                setSavedNotice(false);
                updateMutation.reset();
              }}
              className="w-full max-w-md rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.status})
                </option>
              ))}
            </select>
          </div>

          {policyQuery.isError ? (
            <ErrorBanner
              error={policyQuery.error}
              title="Failed to load policy"
              onRetry={() => policyQuery.refetch()}
            />
          ) : policyQuery.isPending || !policy ? (
            <div className="h-52 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
          ) : (
            <form
              onSubmit={handleSave}
              className="space-y-4 rounded-xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="flex items-center justify-between border-b border-gray-200 pb-3 dark:border-gray-800">
                <div>
                  <h2 className="text-sm font-semibold">
                    Policy for {activeService?.name}
                  </h2>
                  <p className="font-mono text-[11px] text-gray-400">
                    Policy ID: {policy.id}
                  </p>
                </div>
              </div>

              {savedNotice && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-300">
                  Escalation policy updated.
                </div>
              )}

              {updateMutation.isError && (
                <ErrorBanner
                  error={updateMutation.error}
                  title="Policy update rejected"
                />
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Level 1 — Active Engineer (Same Team)
                  </label>
                  <select
                    value={val("level1")}
                    onChange={(e) =>
                      setOverrides((o) => ({ ...o, level1: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-950"
                  >
                    <option value={policy.level1}>
                      Current ({policy.level1.slice(0, 8)}…)
                    </option>
                    {engineers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Level 2 — Active Engineer (Same Team)
                  </label>
                  <select
                    value={val("level2")}
                    onChange={(e) =>
                      setOverrides((o) => ({ ...o, level2: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-950"
                  >
                    <option value={policy.level2}>
                      Current ({policy.level2.slice(0, 8)}…)
                    </option>
                    {engineers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Level 3 — Active Team Lead (Same Team)
                  </label>
                  <select
                    value={val("level3")}
                    onChange={(e) =>
                      setOverrides((o) => ({ ...o, level3: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-950"
                  >
                    <option value={policy.level3}>
                      Current ({policy.level3.slice(0, 8)}…)
                    </option>
                    {leads.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Fallback Admin (Active Admin UUID)
                  </label>
                  <input
                    type="text"
                    value={val("fallbackAdmin")}
                    onChange={(e) =>
                      setOverrides((o) => ({
                        ...o,
                        fallbackAdmin: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs dark:border-gray-700 dark:bg-gray-950"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={
                    Object.keys(overrides).length === 0 ||
                    updateMutation.isPending
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 dark:bg-emerald-500 dark:text-gray-950"
                >
                  <Save className="h-3.5 w-3.5" />
                  {updateMutation.isPending ? "Saving…" : "Update Policy (S7)"}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
};

export default PoliciesPage;
