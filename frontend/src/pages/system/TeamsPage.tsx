import { useState, type FormEvent } from "react";
import { Building2, Pencil, Plus, ShieldAlert } from "lucide-react";
import {
  useCreateTeam,
  useTeams,
  useUpdateTeam,
  type AccountStatus,
  type TeamResponse,
} from "../../features/identity.api";
import {
  AccountStatusBadge,
  EmptyState,
  ErrorBanner,
  ModalShell,
  PaginationBar,
} from "../../components/ui/Primitives";

const LIMIT = 15;

const TeamsPage = () => {
  const [offset, setOffset] = useState(0);
  const [orderBy, setOrderBy] = useState<"name" | "createdAt">("name");
  const [sort, setSort] = useState<"asc" | "desc">("asc");
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<TeamResponse | null>(null);

  const [newName, setNewName] = useState("");
  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState<AccountStatus>("ACTIVE");

  const query = useTeams({ limit: LIMIT, offset, orderBy, sort });
  const createMutation = useCreateTeam();
  const updateMutation = useUpdateTeam();

  const openEdit = (team: TeamResponse) => {
    updateMutation.reset();
    setEditing(team);
    setEditName(team.name);
    setEditStatus(team.status);
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    createMutation.mutate(
      { name: newName.trim() },
      {
        onSuccess: () => {
          setNewName("");
          setShowCreate(false);
        },
      },
    );
  };

  const handleUpdate = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const payload: { name?: string; status?: AccountStatus } = {};
    if (editName.trim() && editName.trim() !== editing.name) {
      payload.name = editName.trim();
    }
    if (editStatus !== editing.status) {
      payload.status = editStatus;
    }
    if (Object.keys(payload).length === 0) return;

    updateMutation.mutate(
      { teamId: editing.id, payload },
      { onSuccess: () => setEditing(null) },
    );
  };

  const teams = query.data?.data ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Teams Administration
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Create, rename, and activate/deactivate authorization boundary teams
            (T1–T4).
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            createMutation.reset();
            setShowCreate(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
        >
          <Plus className="h-4 w-4" />
          New Team
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900">
        <select
          value={orderBy}
          onChange={(e) => {
            setOffset(0);
            setOrderBy(e.target.value as "name" | "createdAt");
          }}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="name">Sort by Name</option>
          <option value="createdAt">Sort by Created At</option>
        </select>
        <select
          value={sort}
          onChange={(e) => {
            setOffset(0);
            setSort(e.target.value as "asc" | "desc");
          }}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </div>

      {query.isError ? (
        <ErrorBanner
          error={query.error}
          title="Failed to load teams"
          onRetry={() => query.refetch()}
        />
      ) : query.isPending ? (
        <div className="h-48 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900" />
      ) : teams.length === 0 ? (
        <EmptyState
          title="No teams created yet"
          description="Create your first team before provisioning services and responders."
        />
      ) : (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="py-2 pr-3 font-semibold">Team Name</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Team UUID</th>
                  <th className="px-3 py-2 font-semibold">Created</th>
                  <th className="py-2 pl-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {teams.map((team) => (
                  <tr key={team.id}>
                    <td className="py-3 pr-3 font-semibold text-gray-900 dark:text-gray-100">
                      {team.name}
                    </td>
                    <td className="px-3 py-3">
                      <AccountStatusBadge status={team.status} />
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-gray-500 dark:text-gray-400">
                      {team.id}
                    </td>
                    <td className="px-3 py-3 text-gray-500 dark:text-gray-400">
                      {new Date(team.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(team)}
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
            itemCount={teams.length}
            hasMore={query.data.pagination.hasMore}
            isPlaceholderData={query.isPlaceholderData}
            onPrev={() => setOffset((o) => Math.max(0, o - LIMIT))}
            onNext={() => setOffset((o) => o + LIMIT)}
          />
        </div>
      )}

      {showCreate && (
        <ModalShell
          title="Create Team"
          subtitle="Creates a new ACTIVE team (1–50 chars, unique name)."
          maxWidth="max-w-md"
          onClose={() => setShowCreate(false)}
        >
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Team Name *
              </label>
              <input
                type="text"
                required
                maxLength={50}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Core Payments"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>

            {createMutation.isError && (
              <ErrorBanner
                error={createMutation.error}
                title="Could not create team"
              />
            )}

            <div className="flex justify-end gap-2">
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
                {createMutation.isPending ? "Creating…" : "Create Team"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {editing && (
        <ModalShell
          title={`Edit Team: ${editing.name}`}
          subtitle="Rename or change ACTIVE / DEACTIVATED status (T4)."
          maxWidth="max-w-md"
          onClose={() => setEditing(null)}
        >
          <form onSubmit={handleUpdate} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Team Name
              </label>
              <input
                type="text"
                required
                maxLength={50}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Status
              </label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="DEACTIVATED">DEACTIVATED</option>
              </select>
            </div>

            {editStatus === "DEACTIVATED" && editing.status === "ACTIVE" && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Deactivating a team nulls every member&apos;s{" "}
                  <code className="font-mono">teamId</code> &amp;{" "}
                  <code className="font-mono">leadId</code> and revokes all
                  their sessions. Fails if unresolved incidents or services are
                  still attached.
                </span>
              </div>
            )}

            {updateMutation.isError && (
              <ErrorBanner
                error={updateMutation.error}
                title="Could not update team"
              />
            )}

            <div className="flex justify-end gap-2">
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

export default TeamsPage;
