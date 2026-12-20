import type { Severity } from "./incidents.types";
import type { AccountStatus } from "./identity.types";

export interface ServiceResponse {
  id: string;
  name: string;
  defaultSeverity: Severity;
  status: AccountStatus;
  P0ResponseSlaMinutes: number;
  P0ResolutionSlaMinutes: number;
  P1ResponseSlaMinutes: number;
  P1ResolutionSlaMinutes: number;
  P2ResponseSlaMinutes: number;
  P2ResolutionSlaMinutes: number;
  P3ResponseSlaMinutes: number;
  P3ResolutionSlaMinutes: number;
  teamId: string;
  escalationPolicyId: string;
  createdAt: string;
  updatedAt: string;
}

export interface EscalationPolicyResponse {
  id: string;
  level1: string;
  level2: string;
  level3: string;
  fallbackAdmin: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateServiceDto {
  name: string;
  defaultSeverity?: Severity;
  P0ResponseSlaMinutes: number;
  P0ResolutionSlaMinutes: number;
  P1ResponseSlaMinutes: number;
  P1ResolutionSlaMinutes: number;
  P2ResponseSlaMinutes: number;
  P2ResolutionSlaMinutes: number;
  P3ResponseSlaMinutes: number;
  P3ResolutionSlaMinutes: number;
  teamId: string;
  escalationPolicy: {
    level1: string;
    level2: string;
    level3: string;
    fallbackAdmin: string;
  };
}

export interface UpdateServiceDto {
  name?: string;
  defaultSeverity?: Severity;
  status?: AccountStatus;
  P0ResponseSlaMinutes?: number;
  P0ResolutionSlaMinutes?: number;
  P1ResponseSlaMinutes?: number;
  P1ResolutionSlaMinutes?: number;
  P2ResponseSlaMinutes?: number;
  P2ResolutionSlaMinutes?: number;
  P3ResponseSlaMinutes?: number;
  P3ResolutionSlaMinutes?: number;
  teamId?: string;
  escalationPolicyId?: string;
}

export interface UpdateEscalationPolicyDto {
  level1?: string;
  level2?: string;
  level3?: string;
  fallbackAdmin?: string;
}
