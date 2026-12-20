import { useState, type FormEvent } from "react";
import { Pencil, Plus, ShieldAlert, Users } from "lucide-react";
import {
  useCreateUser,
  useTeams,
  useTeamUsers,
  useUpdateUser,
  type AccountStatus,
  type UserResponse,
} from "../../features/identity.api";
import {
  AccountStatusBadge,
  EmptyState,
  ErrorBanner,
  ModalShell,
  PaginationBar,
  RoleBadge,
} from "../../components/ui/Primitives";

const LIMIT = 20;

const UsersPage = () => {
  const teamsQuery = useTeams({ limit: 50, orderBy: "name", sort: "asc" });
  const teams = teamsQuery.data?.data ?? [];
  const activeTeams = teams.filter((t) => t.status === "ACTIVE");

  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const effectiveTeamId = selectedTeamId || teams[0]?.id || "";

  const [roleFilter, setRoleFilter] = useState<"" | "ENGINEER" | "TEAM_LEAD">(
    "",
  );
  const [statusFilter, setStatusFilter] = useState<"" | AccountStatus>("");
  const [offset, setOffset] = useState(0);

  const usersQuery = useTeamUsers(
    effectiveTeamId || undefined,
    {
      limit: LIMIT,
      offset,
      role: roleFilter || undefined,
      status: statusFilter || undefined,
    },
    Boolean(effectiveTeamId),
  );

  const createMutation = useCreateUser();
  const updateMutation = useUpdateUser();

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "ENGINEER" as "ENGINEER" | "TEAM_LEAD",
    teamId: "",
    leadId: "",
  });

  const [editing, setEditing] = useState<UserResponse | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    password: "",
    role: "ENGINEER" as "ENGINEER" | "TEAM_LEAD",
    status: "ACTIVE" as AccountStatus,
    teamId: "",
    leadId: "",
  });

  const leadTeamId = showCreate
    ? createForm.teamId || effectiveTeamId
    : editForm.teamId || editing?.teamId || "";

  const leadsQuery = useTeamUsers(
    leadTeamId || undefined,
    { role: "TEAM_LEAD", status: "ACTIVE", limit: 50 },
    Boolean(leadTeamId) && (showCreate || Boolean(editing)),
  );
  const availableLeads = leadsQuery.data?.data ?? [];

  const openCreate = () => {
    createMutation.reset();
    setCreateForm({
      name: "",
      email: "",
      password: "",
      role: "ENGINEER",
      teamId: activeTeams[0]?.id ?? "",
      leadId: "",
    });
    setShowCreate(true);
  };

  const openEdit = (user: UserResponse) => {
    updateMutation.reset();
    setEditing(user);
    setEditForm({
      name: user.name,
      password: "",
      role: user.role === "TEAM_LEAD" ? "TEAM_LEAD" : "ENGINEER",
      status: user.status,
      teamId: user.teamId ?? "",
      leadId: user.leadId ?? "",
    });
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate(
      {
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        password: createForm.password,
        role: createForm.role,
        ...(createForm.teamId ? { teamId: createForm.teamId } : {}),
        ...(createForm.role === "ENGINEER" && createForm.leadId
          ? { leadId: createForm.leadId }
          : {}),
      },
      { onSuccess: () => setShowCreate(false) },
    );
  };

  const handleUpdate = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const payload: Record<string, string> = {};
    if (editForm.name.trim() && editForm.name.trim() !== editing.name) {
      payload.name = editForm.name.trim();
    }
    if (editForm.password) {
      payload.password = editForm.password;
    }
    if (editing.role !== "ADMIN" && editForm.role !== editing.role) {
      payload.role = editForm.role;
    }
    if (editForm.status !== editing.status) {
      payload.status = editForm.status;
    }
    if (editForm.teamId && editForm.teamId !== (editing.teamId ?? "")) {
      payload.teamId = editForm.teamId;
    }
    if (
      editing.role !== "ADMIN" &&
      editForm.role === "ENGINEER" &&
      editForm.leadId &&
      editForm.leadId !== (editing.leadId ?? "")
    ) {
      payload.leadId = editForm.leadId;
    }

    if (Object.keys(payload).length === 0) return;

    updateMutation.mutate(
      { userId: editing.id, payload },
      { onSuccess: () => setEditing(null) },
    );
  };

  const users = usersQuery.data?.data ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Users Administration
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Provision engineers &amp; team leads, manage team assignments, and
            deactivate accounts (U1–U4).
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
        >
          <Plus className="h-4 w-4" />
          New User
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900">
        <select
          value={effectiveTeamId}
          onChange={(e) => {
            setOffset(0);
            setSelectedTeamId(e.target.value);
          }}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-gray-700 dark:bg-gray-950"
        >
          {teams.length === 0 && <option value="">No teams</option>}
          {teams.map((team) => (
            <option key={team.id} value={team.id}>
              Team: {team.name} ({team.status})
            </option>
          ))}
        </select>

        <select
          value={roleFilter}
          onChange={(e) => {
            setOffset(0);
            setRoleFilter(e.target.value as "" | "ENGINEER" | "TEAM_LEAD");
          }}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="">All Roles</option>
          <option value="ENGINEER">Engineer</option>
          <option value="TEAM_LEAD">Team Lead</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            setOffset(0);
            setStatusFilter(e.target.value as "" | AccountStatus);
          }}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="">All Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="DEACTIVATED">DEACTIVATED</option>
        </select>
      </div>

      {usersQuery.isError ? (
        <ErrorBanner
          error={usersQuery.error}
          title="Failed to load team users"
          onRetry={() => usersQuery.refetch()}
        />
      ) : !effectiveTeamId ? (
        <EmptyState
          title="Create a team first"
          description="Select a team above to view and manage its users."
        />
      ) : usersQuery.isPending ? (
        <div className="h-48 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : users.length === 0 ? (
        <EmptyState
          title="No users match the selected filters"
          description="Provision a new Engineer or Team Lead for this team."
        />
      ) : (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="py-2 pr-3 font-semibold">User</th>
                  <th className="px-3 py-2 font-semibold">Role</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Lead ID</th>
                  <th className="py-2 pl-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-3">
                      <p className="font-semibold text-gray-900 dark:text-gray-100">
                        {u.name}
                      </p>
                      <p className="text-[11px] text-gray-500">{u.email}</p>
                    </td>
                    <td className="px-3 py-3">
                      <RoleBadge role={u.role} />
                    </td>
                    <td className="px-3 py-3">
                      <AccountStatusBadge status={u.status} />
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-gray-500">
                      {u.leadId ? `${u.leadId.slice(0, 8)}…` : "—"}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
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
            itemCount={users.length}
            hasMore={usersQuery.data.pagination.hasMore}
            isPlaceholderData={usersQuery.isPlaceholderData}
            onPrev={() => setOffset((o) => Math.max(0, o - LIMIT))}
            onNext={() => setOffset((o) => o + LIMIT)}
          />
        </div>
      )}

      {showCreate && (
        <ModalShell
          title="Create User"
          subtitle="Admin users are seeded via CLI only; create Engineer or Team Lead accounts here (U1)."
          maxWidth="max-w-md"
          onClose={() => setShowCreate(false)}
        >
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold">Name *</label>
              <input
                type="text"
                required
                maxLength={50}
                value={createForm.name}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, name: e.target.value }))
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Email *</label>
              <input
                type="email"
                required
                maxLength={72}
                value={createForm.email}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, email: e.target.value }))
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">
                Password * (8–24 chars)
              </label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={24}
                value={createForm.password}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, password: e.target.value }))
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">Role</label>
                <select
                  value={createForm.role}
                  onChange={(e) =>
                    setCreateForm((f) => ({
                      ...f,
                      role: e.target.value as "ENGINEER" | "TEAM_LEAD",
                      leadId: "",
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                >
                  <option value="ENGINEER">ENGINEER</option>
                  <option value="TEAM_LEAD">TEAM_LEAD</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Team (ACTIVE)
                </label>
                <select
                  value={createForm.teamId}
                  onChange={(e) =>
                    setCreateForm((f) => ({
                      ...f,
                      teamId: e.target.value,
                      leadId: "",
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                >
                  <option value="">No team yet</option>
                  {activeTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {createForm.role === "ENGINEER" && createForm.teamId && (
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Reporting Team Lead (optional)
                </label>
                <select
                  value={createForm.leadId}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, leadId: e.target.value }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                >
                  <option value="">None</option>
                  {availableLeads.map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {createMutation.isError && (
              <ErrorBanner
                error={createMutation.error}
                title="Could not create user"
              />
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium dark:border-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
              >
                {createMutation.isPending ? "Creating…" : "Create User"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {editing && (
        <ModalShell
          title={`Edit User: ${editing.name}`}
          subtitle={`${editing.email} (email is immutable · U4)`}
          maxWidth="max-w-md"
          onClose={() => setEditing(null)}
        >
          <form onSubmit={handleUpdate} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold">Name</label>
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
              <label className="mb-1 block text-xs font-semibold">
                Reset Password (optional, 8–24 chars)
              </label>
              <input
                type="password"
                minLength={8}
                maxLength={24}
                placeholder="Leave blank to keep current password"
                value={editForm.password}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, password: e.target.value }))
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              {editing.role !== "ADMIN" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold">Role</label>
                  <select
                    value={editForm.role}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        role: e.target.value as "ENGINEER" | "TEAM_LEAD",
                      }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                  >
                    <option value="ENGINEER">ENGINEER</option>
                    <option value="TEAM_LEAD">TEAM_LEAD</option>
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold">Status</label>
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

            <div>
              <label className="mb-1 block text-xs font-semibold">Team</label>
              <select
                value={editForm.teamId}
                onChange={(e) =>
                  setEditForm((f) => ({
                    ...f,
                    teamId: e.target.value,
                    leadId: "",
                  }))
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              >
                <option value="">Keep unchanged</option>
                {activeTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            {editing.role !== "ADMIN" &&
              editForm.role === "ENGINEER" &&
              leadTeamId && (
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Reporting Team Lead
                  </label>
                  <select
                    value={editForm.leadId}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, leadId: e.target.value }))
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
                  >
                    <option value="">Keep unchanged</option>
                    {availableLeads.map((lead) => (
                      <option key={lead.id} value={lead.id}>
                        {lead.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-200">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>
                Changing role, team, password, or status revokes all active
                sessions for this user immediately.
              </span>
            </div>

            {updateMutation.isError && (
              <ErrorBanner
                error={updateMutation.error}
                title="Could not update user"
              />
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium dark:border-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updateMutation.isPending}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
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

export default UsersPage;
