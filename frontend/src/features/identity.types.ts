import type { userRole } from "../auth/auth.api";

export type AccountStatus = "ACTIVE" | "DEACTIVATED";

export interface OffsetPagination {
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface OffsetPage<T> {
  data: T[];
  pagination: OffsetPagination;
}

export interface TeamResponse {
  id: string;
  name: string;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

export interface UserResponse {
  id: string;
  name: string;
  email: string;
  role: userRole;
  status: AccountStatus;
  teamId: string | null;
  leadId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTeamDto {
  name: string;
}

export interface UpdateTeamDto {
  name?: string;
  status?: AccountStatus;
}

export interface CreateUserDto {
  name: string;
  email: string;
  password: string;
  role?: "ENGINEER" | "TEAM_LEAD";
  teamId?: string;
  leadId?: string;
}

export interface UpdateUserDto {
  name?: string;
  password?: string;
  role?: "ENGINEER" | "TEAM_LEAD";
  status?: AccountStatus;
  teamId?: string;
  leadId?: string;
}
