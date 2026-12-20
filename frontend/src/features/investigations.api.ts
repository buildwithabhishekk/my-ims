import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "../lib/api";
import { incidentKeys } from "./incidents.api";
import type {
  InvestigationResponse,
  InvestigationsPage,
} from "./investigations.types";

export * from "./investigations.types";

export const investigationKeys = {
  all: (incidentId: string) => ["investigations", incidentId] as const,
  list: (incidentId: string, limit: number, offset: number, sort: "asc" | "desc") =>
    [...investigationKeys.all(incidentId), "list", { limit, offset, sort }] as const,
  detail: (incidentId: string, investigationId: string) =>
    [...investigationKeys.all(incidentId), "detail", investigationId] as const,
};

/** N2: List investigations for an incident; polls every 3s while any entry is REQUESTED or RUNNING. */
export function useInvestigations(
  incidentId: string | undefined,
  limit = 10,
  offset = 0,
  sort: "asc" | "desc" = "desc",
) {
  return useQuery({
    queryKey: investigationKeys.list(incidentId ?? "", limit, offset, sort),
    queryFn: async ({ signal }) => {
      const res = await api.get<InvestigationsPage>(
        `/incidents/${incidentId}/investigations`,
        { params: { limit, offset, orderBy: "createdAt", sort }, signal },
      );
      return res.data;
    },
    enabled: Boolean(incidentId),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      const items = query.state.data?.data ?? [];
      return items.some(
        (item) => item.status === "REQUESTED" || item.status === "RUNNING",
      )
        ? 3_000
        : false;
    },
  });
}

/** N3: Read one investigation with brief and evidence; polls every 3s while REQUESTED or RUNNING. */
export function useInvestigationDetail(
  incidentId: string | undefined,
  investigationId: string | undefined,
) {
  return useQuery({
    queryKey: investigationKeys.detail(
      incidentId ?? "",
      investigationId ?? "",
    ),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: InvestigationResponse }>(
        `/incidents/${incidentId}/investigations/${investigationId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(incidentId && investigationId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "REQUESTED" || status === "RUNNING" ? 3_000 : false;
    },
  });
}

/** N1: Request an AI investigation brief with a required Idempotency-Key (no body allowed). */
export function useRequestInvestigation(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (idempotencyKey: string) => {
      const res = await api.post<{ data: InvestigationResponse }>(
        `/incidents/${incidentId}/investigations`,
        undefined,
        {
          headers: {
            "Idempotency-Key": idempotencyKey,
          },
        },
      );
      return {
        investigation: res.data.data,
        reusedOrReplayed: res.status === 200,
      };
    },
    onSuccess: ({ investigation }) => {
      qc.invalidateQueries({ queryKey: investigationKeys.all(incidentId) });
      qc.setQueryData(
        investigationKeys.detail(incidentId, investigation.id),
        investigation,
      );
      qc.invalidateQueries({ queryKey: incidentKeys.timelineAll(incidentId) });
    },
  });
}
