import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "../lib/api";
import type {
  AccountStatus,
  CreateTeamDto,
  CreateUserDto,
  OffsetPage,
  TeamResponse,
  UpdateTeamDto,
  UpdateUserDto,
  UserResponse,
} from "./identity.types";

export * from "./identity.types";

export const identityKeys = {
  teamsAll: ["identity", "teams"] as const,
  teams: (params: {
    limit: number;
    offset: number;
    orderBy: "name" | "createdAt";
    sort: "asc" | "desc";
  }) => [...identityKeys.teamsAll, "list", params] as const,
  team: (teamId: string) => [...identityKeys.teamsAll, "detail", teamId] as const,
  teamUsersAll: (teamId: string) =>
    ["identity", "teams", teamId, "users"] as const,
  teamUsers: (
    teamId: string,
    params: {
      limit: number;
      offset: number;
      role?: "ENGINEER" | "TEAM_LEAD";
      status?: AccountStatus;
      orderBy?: "name" | "createdAt";
      sort?: "asc" | "desc";
    },
  ) => [...identityKeys.teamUsersAll(teamId), params] as const,
  user: (userId: string) => ["identity", "users", userId] as const,
};

/** T2: List teams (ADMIN only). */
export function useTeams(
  params: {
    limit?: number;
    offset?: number;
    orderBy?: "name" | "createdAt";
    sort?: "asc" | "desc";
  } = {},
  enabled = true,
) {
  const queryParams = {
    limit: params.limit ?? 20,
    offset: params.offset ?? 0,
    orderBy: params.orderBy ?? "name",
    sort: params.sort ?? "asc",
  } as const;

  return useQuery({
    queryKey: identityKeys.teams(queryParams),
    queryFn: async ({ signal }) => {
      const res = await api.get<OffsetPage<TeamResponse>>("/identity/teams", {
        params: queryParams,
        signal,
      });
      return res.data;
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** T3: Get one team (ADMIN any; E/TL own team). */
export function useTeam(teamId: string | undefined) {
  return useQuery({
    queryKey: identityKeys.team(teamId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: TeamResponse }>(
        `/identity/teams/${teamId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(teamId),
  });
}

/** T1: Create team (ADMIN). */
export function useCreateTeam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateTeamDto) => {
      const res = await api.post<{ data: TeamResponse }>(
        "/identity/teams",
        payload,
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: identityKeys.teamsAll });
    },
  });
}

/** T4: Rename or (de)activate team (ADMIN). */
export function useUpdateTeam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      teamId,
      payload,
    }: {
      teamId: string;
      payload: UpdateTeamDto;
    }) => {
      const res = await api.patch<{ data: TeamResponse }>(
        `/identity/teams/${teamId}`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: (team) => {
      qc.invalidateQueries({ queryKey: identityKeys.teamsAll });
      qc.setQueryData(identityKeys.team(team.id), team);
    },
  });
}

/** U2: List users of a team (ADMIN any; TEAM_LEAD own team). */
export function useTeamUsers(
  teamId: string | undefined,
  params: {
    limit?: number;
    offset?: number;
    role?: "ENGINEER" | "TEAM_LEAD";
    status?: AccountStatus;
    orderBy?: "name" | "createdAt";
    sort?: "asc" | "desc";
  } = {},
  enabled = true,
) {
  const queryParams = {
    limit: params.limit ?? 50,
    offset: params.offset ?? 0,
    ...(params.role ? { role: params.role } : {}),
    ...(params.status ? { status: params.status } : {}),
    orderBy: params.orderBy ?? ("name" as const),
    sort: params.sort ?? ("asc" as const),
  };

  return useQuery({
    queryKey: identityKeys.teamUsers(teamId ?? "", queryParams),
    queryFn: async ({ signal }) => {
      const res = await api.get<OffsetPage<UserResponse>>(
        `/identity/teams/${teamId}/users`,
        { params: queryParams, signal },
      );
      return res.data;
    },
    placeholderData: keepPreviousData,
    enabled: Boolean(teamId) && enabled,
  });
}

/** U3: Get one user by ID (ADMIN any; TEAM_LEAD own team). */
export function useUser(userId: string | undefined) {
  return useQuery({
    queryKey: identityKeys.user(userId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: UserResponse }>(
        `/identity/users/${userId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(userId),
  });
}

/** U1: Create user (ADMIN). */
export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateUserDto) => {
      const res = await api.post<{ data: UserResponse }>(
        "/identity/users",
        payload,
      );
      return res.data.data;
    },
    onSuccess: (user) => {
      if (user.teamId) {
        qc.invalidateQueries({
          queryKey: identityKeys.teamUsersAll(user.teamId),
        });
      }
      qc.invalidateQueries({ queryKey: ["identity", "teams"] });
    },
  });
}

/** U4: Update or deactivate user (ADMIN). */
export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      userId,
      payload,
    }: {
      userId: string;
      payload: UpdateUserDto;
    }) => {
      const res = await api.patch<{ data: UserResponse }>(
        `/identity/users/${userId}`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: (user) => {
      qc.setQueryData(identityKeys.user(user.id), user);
      qc.invalidateQueries({ queryKey: ["identity", "teams"] });
    },
  });
}
