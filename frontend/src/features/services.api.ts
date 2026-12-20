import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "../lib/api";
import type { OffsetPage } from "./identity.types";
import type {
  CreateServiceDto,
  EscalationPolicyResponse,
  ServiceResponse,
  UpdateEscalationPolicyDto,
  UpdateServiceDto,
} from "./services.types";

export * from "./services.types";

export const serviceKeys = {
  all: ["services"] as const,
  list: (params: {
    limit: number;
    offset: number;
    teamId?: string;
    orderBy: "name" | "createdAt";
    sort: "asc" | "desc";
  }) => [...serviceKeys.all, "list", params] as const,
  detail: (serviceId: string) =>
    [...serviceKeys.all, "detail", serviceId] as const,
  policy: (serviceId: string, policyId: string) =>
    [...serviceKeys.detail(serviceId), "policy", policyId] as const,
};

/** S2: List services (ADMIN any team; E/TL own team). */
export function useServices(
  params: {
    limit?: number;
    offset?: number;
    teamId?: string;
    orderBy?: "name" | "createdAt";
    sort?: "asc" | "desc";
  } = {},
  enabled = true,
) {
  const queryParams = {
    limit: params.limit ?? 20,
    offset: params.offset ?? 0,
    ...(params.teamId ? { teamId: params.teamId } : {}),
    orderBy: params.orderBy ?? ("name" as const),
    sort: params.sort ?? ("asc" as const),
  };

  return useQuery({
    queryKey: serviceKeys.list(queryParams),
    queryFn: async ({ signal }) => {
      const res = await api.get<OffsetPage<ServiceResponse>>("/services", {
        params: queryParams,
        signal,
      });
      return res.data;
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** S3: Get one service. */
export function useService(serviceId: string | undefined) {
  return useQuery({
    queryKey: serviceKeys.detail(serviceId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: ServiceResponse }>(
        `/services/${serviceId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(serviceId),
  });
}

/** S1: Create service + its single escalation policy inline (ADMIN). */
export function useCreateService() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateServiceDto) => {
      const res = await api.post<{ data: ServiceResponse }>(
        "/services",
        payload,
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: serviceKeys.all });
    },
  });
}

/** S4: Update service metadata, SLA thresholds, or status (ADMIN). */
export function useUpdateService() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      serviceId,
      payload,
    }: {
      serviceId: string;
      payload: UpdateServiceDto;
    }) => {
      const res = await api.patch<{ data: ServiceResponse }>(
        `/services/${serviceId}`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: (svc) => {
      qc.setQueryData(serviceKeys.detail(svc.id), svc);
      qc.invalidateQueries({ queryKey: serviceKeys.all });
    },
  });
}

/** S6: Get a service's escalation policy (ADMIN any; TEAM_LEAD own team). */
export function useEscalationPolicy(
  serviceId: string | undefined,
  policyId: string | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: serviceKeys.policy(serviceId ?? "", policyId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: EscalationPolicyResponse }>(
        `/services/${serviceId}/escalation-policies/${policyId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(serviceId && policyId) && enabled,
  });
}

/** S7: Update escalation policy responders (ADMIN). */
export function useUpdateEscalationPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      serviceId,
      policyId,
      payload,
    }: {
      serviceId: string;
      policyId: string;
      payload: UpdateEscalationPolicyDto;
    }) => {
      const res = await api.patch<{ data: EscalationPolicyResponse }>(
        `/services/${serviceId}/escalation-policies/${policyId}`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: (policy, vars) => {
      qc.setQueryData(
        serviceKeys.policy(vars.serviceId, vars.policyId),
        policy,
      );
    },
  });
}
