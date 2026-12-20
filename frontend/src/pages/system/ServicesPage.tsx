import { useState, type FormEvent } from "react";
import { Pencil, Plus, Server } from "lucide-react";
import { useCurrentUser } from "../../auth/auth.api";
import { useTeams, useTeamUsers } from "../../features/identity.api";
import type { AccountStatus } from "../../features/identity.types";
import type { Severity } from "../../features/incidents.types";
import {
  useCreateService,
  useServices,
  useUpdateService,
  type ServiceResponse,
} from "../../features/services.api";
import {
  AccountStatusBadge,
  EmptyState,
  ErrorBanner,
  ModalShell,
  PaginationBar,
  SeverityBadge,
} from "../../components/ui/Primitives";

const LIMIT = 15;
const SEVERITIES: Severity[] = ["P0", "P1", "P2", "P3"];

const DEFAULT_SLAS = {
  P0ResponseSlaMinutes: 15,
  P0ResolutionSlaMinutes: 60,
  P1ResponseSlaMinutes: 30,
  P1ResolutionSlaMinutes: 180,
  P2ResponseSlaMinutes: 60,
  P2ResolutionSlaMinutes: 480,
  P3ResponseSlaMinutes: 240,
  P3ResolutionSlaMinutes: 1440,
};

const ServicesPage = () => {
  const { data: currentUser } = useCurrentUser();
  const [teamFilter, setTeamFilter] = useState("");
  const [offset, setOffset] = useState(0);

  const teamsQuery = useTeams({ limit: 50 });
  const teams = teamsQuery.data?.data ?? [];
  const activeTeams = teams.filter((t) => t.status === "ACTIVE");
  const teamNames = new Map(teams.map((t) => [t.id, t.name]));

  const servicesQuery = useServices({
    limit: LIMIT,
    offset,
    teamId: teamFilter || undefined,
  });

  const createMutation = useCreateService();
  const updateMutation = useUpdateService();

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    defaultSeverity: "P1" as Severity,
    teamId: "",
    ...DEFAULT_SLAS,
    level1: "",
    level2: "",
    level3: "",
    fallbackAdmin: currentUser?.userId ?? "",
  });

  const [editing, setEditing] = useState<ServiceResponse | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    defaultSeverity: "P1" as Severity,
    status: "ACTIVE" as AccountStatus,
    ...DEFAULT_SLAS,
  });
  const [slaValidationError, setSlaValidationError] = useState<string | null>(
    null,
  );

  const teamUsersQuery = useTeamUsers(
    createForm.teamId || undefined,
    { status: "ACTIVE", limit: 50 },
    showCreate && Boolean(createForm.teamId),
  );
  const activeEngineers = (teamUsersQuery.data?.data ?? []).filter(
    (u) => u.role === "ENGINEER",
  );
  const activeLeads = (teamUsersQuery.data?.data ?? []).filter(
    (u) => u.role === "TEAM_LEAD",
  );

  const validateSlaMatrix = (slas: typeof DEFAULT_SLAS): string | null => {
    const pairs: [string, number, number][] = [
      ["P0", slas.P0ResponseSlaMinutes, slas.P0ResolutionSlaMinutes],
      ["P1", slas.P1ResponseSlaMinutes, slas.P1ResolutionSlaMinutes],
      ["P2", slas.P2ResponseSlaMinutes, slas.P2ResolutionSlaMinutes],
      ["P3", slas.P3ResponseSlaMinutes, slas.P3ResolutionSlaMinutes],
    ];
    for (const [sev, resp, res] of pairs) {
      if (resp <= 0 || res <= 0) {
        return `${sev} SLA minutes must be positive integers.`;
      }
      if (res < resp) {
        return `${sev} Resolution SLA (${res}m) must be ≥ Response SLA (${resp}m).`;
      }
    }
    return null;
  };

  const openCreate = () => {
    createMutation.reset();
    setSlaValidationError(null);
    setCreateForm({
      name: "",
      defaultSeverity: "P1",
      teamId: activeTeams[0]?.id ?? "",
      ...DEFAULT_SLAS,
      level1: "",
      level2: "",
      level3: "",
      fallbackAdmin: currentUser?.userId ?? "",
    });
    setShowCreate(true);
  };

  const openEdit = (svc: ServiceResponse) => {
    updateMutation.reset();
    setSlaValidationError(null);
    setEditing(svc);
    setEditForm({
      name: svc.name,
      defaultSeverity: svc.defaultSeverity,
      status: svc.status,
      P0ResponseSlaMinutes: svc.P0ResponseSlaMinutes,
      P0ResolutionSlaMinutes: svc.P0ResolutionSlaMinutes,
      P1ResponseSlaMinutes: svc.P1ResponseSlaMinutes,
      P1ResolutionSlaMinutes: svc.P1ResolutionSlaMinutes,
      P2ResponseSlaMinutes: svc.P2ResponseSlaMinutes,
      P2ResolutionSlaMinutes: svc.P2ResolutionSlaMinutes,
      P3ResponseSlaMinutes: svc.P3ResponseSlaMinutes,
      P3ResolutionSlaMinutes: svc.P3ResolutionSlaMinutes,
    });
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const err = validateSlaMatrix(createForm);
    if (err) {
      setSlaValidationError(err);
      return;
    }
    setSlaValidationError(null);

    createMutation.mutate(
      {
        name: createForm.name.trim(),
        defaultSeverity: createForm.defaultSeverity,
        teamId: createForm.teamId,
        P0ResponseSlaMinutes: Number(createForm.P0ResponseSlaMinutes),
        P0ResolutionSlaMinutes: Number(createForm.P0ResolutionSlaMinutes),
        P1ResponseSlaMinutes: Number(createForm.P1ResponseSlaMinutes),
        P1ResolutionSlaMinutes: Number(createForm.P1ResolutionSlaMinutes),
        P2ResponseSlaMinutes: Number(createForm.P2ResponseSlaMinutes),
        P2ResolutionSlaMinutes: Number(createForm.P2ResolutionSlaMinutes),
        P3ResponseSlaMinutes: Number(createForm.P3ResponseSlaMinutes),
        P3ResolutionSlaMinutes: Number(createForm.P3ResolutionSlaMinutes),
        escalationPolicy: {
          level1: createForm.level1,
          level2: createForm.level2,
          level3: createForm.level3,
          fallbackAdmin: createForm.fallbackAdmin.trim(),
        },
      },
      { onSuccess: () => setShowCreate(false) },
    );
  };

  const handleUpdate = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const err = validateSlaMatrix(editForm);
    if (err) {
      setSlaValidationError(err);
      return;
    }
    setSlaValidationError(null);

    updateMutation.mutate(
      {
        serviceId: editing.id,
        payload: {
          name: editForm.name.trim(),
          defaultSeverity: editForm.defaultSeverity,
          status: editForm.status,
          P0ResponseSlaMinutes: Number(editForm.P0ResponseSlaMinutes),
          P0ResolutionSlaMinutes: Number(editForm.P0ResolutionSlaMinutes),
          P1ResponseSlaMinutes: Number(editForm.P1ResponseSlaMinutes),
          P1ResolutionSlaMinutes: Number(editForm.P1ResolutionSlaMinutes),
          P2ResponseSlaMinutes: Number(editForm.P2ResponseSlaMinutes),
          P2ResolutionSlaMinutes: Number(editForm.P2ResolutionSlaMinutes),
          P3ResponseSlaMinutes: Number(editForm.P3ResponseSlaMinutes),
          P3ResolutionSlaMinutes: Number(editForm.P3ResolutionSlaMinutes),
        },
      },
      { onSuccess: () => setEditing(null) },
    );
  };

  const services = servicesQuery.data?.data ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Server className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Services &amp; SLA Configuration
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Register services with P0–P3 SLA thresholds and their inline 4-tier
            escalation policy (S1–S4).
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
        >
          <Plus className="h-4 w-4" />
          New Service
        </button>
      </div>

      <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900">
        <select
          value={teamFilter}
          onChange={(e) => {
            setOffset(0);
            setTeamFilter(e.target.value);
          }}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="">All Teams</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>

      {servicesQuery.isError ? (
        <ErrorBanner
          error={servicesQuery.error}
          title="Failed to load services"
          onRetry={() => servicesQuery.refetch()}
        />
      ) : servicesQuery.isPending ? (
        <div className="h-48 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : services.length === 0 ? (
        <EmptyState
          title="No services registered"
          description="Create a service with its SLA thresholds and 4-tier escalation policy."
        />
      ) : (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="py-2 pr-3 font-semibold">Service</th>
                  <th className="px-3 py-2 font-semibold">Team</th>
                  <th className="px-3 py-2 font-semibold">Default</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">P0 / P1 SLAs (m)</th>
                  <th className="py-2 pl-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {services.map((svc) => (
                  <tr key={svc.id}>
                    <td className="py-3 pr-3">
                      <p className="font-semibold text-gray-900 dark:text-gray-100">
                        {svc.name}
                      </p>
                      <p className="font-mono text-[10px] text-gray-400">
                        {svc.id}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-gray-700 dark:text-gray-300">
                      {teamNames.get(svc.teamId) ?? svc.teamId.slice(0, 8)}
                    </td>
                    <td className="px-3 py-3">
                      <SeverityBadge severity={svc.defaultSeverity} />
                    </td>
                    <td className="px-3 py-3">
                      <AccountStatusBadge status={svc.status} />
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-gray-600 dark:text-gray-300">
                      P0: {svc.P0ResponseSlaMinutes}/{svc.P0ResolutionSlaMinutes} ·
                      P1: {svc.P1ResponseSlaMinutes}/{svc.P1ResolutionSlaMinutes}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(svc)}
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <PaginationBar
            offset={offset}
            limit={LIMIT}
            itemCount={services.length}
            hasMore={servicesQuery.data.pagination.hasMore}
            isPlaceholderData={servicesQuery.isPlaceholderData}
            onPrev={() => setOffset((o) => Math.max(0, o - LIMIT))}
            onNext={() => setOffset((o) => o + LIMIT)}
          />
        </div>
      )}

      {showCreate && (
        <ModalShell
          title="Create Service & Escalation Policy"
          subtitle="Creates the service and its single 4-tier escalation policy atomically (S1)."
          maxWidth="max-w-2xl"
          onClose={() => setShowCreate(false)}
        >
          <form onSubmit={handleCreate} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold">Service Name *</label>
                <input
                  type="text"
                  required
                  maxLength={50}
                  value={createForm.name}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, name: e.target.value }))
                  }
                  placeholder="e.g. checkout-api"
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">Default Severity</label>
                <select
                  value={createForm.defaultSeverity}
                  onChange={(e) =>
                    setCreateForm((f) => ({
                      ...f,
                      defaultSeverity: e.target.value as Severity,
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                >
                  {SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block font-semibold">Owning Team *</label>
              <select
                required
                value={createForm.teamId}
                onChange={(e) =>
                  setCreateForm((f) => ({
                    ...f,
                    teamId: e.target.value,
                    level1: "",
                    level2: "",
                    level3: "",
                  }))
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              >
                <option value="">Select ACTIVE team…</option>
                {activeTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950">
              <h3 className="font-semibold text-gray-800 dark:text-gray-200">
                SLA Thresholds (Minutes · Resolution ≥ Response)
              </h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {(
                  [
                    ["P0 Resp", "P0ResponseSlaMinutes"],
                    ["P0 Res", "P0ResolutionSlaMinutes"],
                    ["P1 Resp", "P1ResponseSlaMinutes"],
                    ["P1 Res", "P1ResolutionSlaMinutes"],
                    ["P2 Resp", "P2ResponseSlaMinutes"],
                    ["P2 Res", "P2ResolutionSlaMinutes"],
                    ["P3 Resp", "P3ResponseSlaMinutes"],
                    ["P3 Res", "P3ResolutionSlaMinutes"],
                  ] as const
                ).map(([label, key]) => (
                  <div key={key}>
                    <label className="mb-0.5 block text-[11px] text-gray-500">
                      {label}
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={createForm[key]}
                      onChange={(e) =>
                        setCreateForm((f) => ({
                          ...f,
                          [key]: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-gray-700 dark:bg-gray-900"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950">
              <h3 className="font-semibold text-gray-800 dark:text-gray-200">
                Inline Escalation Policy (Required)
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">
                    Level 1 (Active Engineer) *
                  </label>
                  <select
                    required
                    value={createForm.level1}
                    onChange={(e) =>
                      setCreateForm((f) => ({ ...f, level1: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900"
                  >
                    <option value="">Select Engineer…</option>
                    {activeEngineers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">
                    Level 2 (Active Engineer) *
                  </label>
                  <select
                    required
                    value={createForm.level2}
                    onChange={(e) =>
                      setCreateForm((f) => ({ ...f, level2: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900"
                  >
                    <option value="">Select Engineer…</option>
                    {activeEngineers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">
                    Level 3 (Active Team Lead) *
                  </label>
                  <select
                    required
                    value={createForm.level3}
                    onChange={(e) =>
                      setCreateForm((f) => ({ ...f, level3: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900"
                  >
                    <option value="">Select Team Lead…</option>
                    {activeLeads.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">
                    Fallback Admin UUID *
                  </label>
                  <input
                    type="text"
                    required
                    value={createForm.fallbackAdmin}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        fallbackAdmin: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-gray-700 dark:bg-gray-900"
                  />
                </div>
              </div>
            </div>

            {slaValidationError && (
              <p className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {slaValidationError}
              </p>
            )}
            {createMutation.isError && (
              <ErrorBanner
                error={createMutation.error}
                title="Could not create service"
              />
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-gray-300 px-3.5 py-2 font-medium dark:border-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
              >
                {createMutation.isPending ? "Creating…" : "Create Service"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {editing && (
        <ModalShell
          title={`Edit Service: ${editing.name}`}
          subtitle="Updates name, status, default severity, or SLA thresholds (blocked while open incidents exist · S4)."
          maxWidth="max-w-xl"
          onClose={() => setEditing(null)}
        >
          <form onSubmit={handleUpdate} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block font-semibold">Name</label>
                <input
                  type="text"
                  required
                  maxLength={50}
                  value={editForm.name}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, name: e.target.value }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">Default Severity</label>
                <select
                  value={editForm.defaultSeverity}
                  onChange={(e) =>
                    setEditForm((f) => ({
                      ...f,
                      defaultSeverity: e.target.value as Severity,
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                >
                  {SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">Status</label>
                <select
                  value={editForm.status}
                  onChange={(e) =>
                    setEditForm((f) => ({
                      ...f,
                      status: e.target.value as AccountStatus,
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="DEACTIVATED">DEACTIVATED</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {(
                [
                  ["P0 Resp", "P0ResponseSlaMinutes"],
                  ["P0 Res", "P0ResolutionSlaMinutes"],
                  ["P1 Resp", "P1ResponseSlaMinutes"],
                  ["P1 Res", "P1ResolutionSlaMinutes"],
                  ["P2 Resp", "P2ResponseSlaMinutes"],
                  ["P2 Res", "P2ResolutionSlaMinutes"],
                  ["P3 Resp", "P3ResponseSlaMinutes"],
                  ["P3 Res", "P3ResolutionSlaMinutes"],
                ] as const
              ).map(([label, key]) => (
                <div key={key}>
                  <label className="mb-0.5 block text-[11px] text-gray-500">
                    {label}
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={editForm[key]}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        [key]: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-gray-700 dark:bg-gray-950"
                  />
                </div>
              ))}
            </div>

            {slaValidationError && (
              <p className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {slaValidationError}
              </p>
            )}
            {updateMutation.isError && (
              <ErrorBanner
                error={updateMutation.error}
                title="Could not update service"
              />
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-gray-300 px-3.5 py-2 font-medium dark:border-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updateMutation.isPending}
                className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
              >
                {updateMutation.isPending ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
};

export default ServicesPage;
