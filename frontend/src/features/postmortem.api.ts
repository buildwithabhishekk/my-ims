import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { incidentKeys } from "./incidents.api";
import type {
  CreateManualPostmortemDto,
  PostmortemContentUpdate,
  PostmortemResponse,
} from "./postmortem.types";

export * from "./postmortem.types";

export const postmortemKeys = {
  detail: (incidentId: string) => ["postmortem", incidentId] as const,
};

/** P1: Read postmortem; auto-polls every 5s while generationStatus === GENERATING. */
export function usePostmortem(incidentId: string | undefined) {
  return useQuery({
    queryKey: postmortemKeys.detail(incidentId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: PostmortemResponse }>(
        `/incidents/${incidentId}/postmortem`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(incidentId),
    refetchInterval: (query) =>
      query.state.data?.generationStatus === "GENERATING" ? 5_000 : false,
  });
}

/** P2: Edit one or more content fields on a DRAFT/PENDING postmortem. */
export function useEditPostmortem(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: PostmortemContentUpdate) => {
      const res = await api.patch<{ data: PostmortemResponse }>(
        `/incidents/${incidentId}/postmortem`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      qc.setQueryData(postmortemKeys.detail(incidentId), updated);
    },
  });
}

/** P3: Approve DRAFT/PENDING postmortem (chain members only) — atomically closes incident. */
export function useApprovePostmortem(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.patch<{ data: PostmortemResponse }>(
        `/incidents/${incidentId}/postmortem`,
        { reviewStatus: "REVIEWED" },
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      qc.setQueryData(postmortemKeys.detail(incidentId), updated);
      qc.invalidateQueries({ queryKey: incidentKeys.detail(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.timelineAll(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.feeds() });
    },
  });
}

/** P4: Retry AI postmortem generation when generationStatus === FAILED. */
export function useRetryPostmortem(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.patch<{ data: PostmortemResponse }>(
        `/incidents/${incidentId}/postmortem`,
        { generationStatus: "GENERATING" },
      );
      return res.data.data;
    },
    onSuccess: (updated) => {
      qc.setQueryData(postmortemKeys.detail(incidentId), updated);
    },
  });
}

/** P5: Manually create postmortem after AI failure (chain members only) — atomically closes incident. */
export function useCreateManualPostmortem(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateManualPostmortemDto) => {
      const res = await api.post<{ data: PostmortemResponse }>(
        `/incidents/${incidentId}/postmortem`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: (created) => {
      qc.setQueryData(postmortemKeys.detail(incidentId), created);
      qc.invalidateQueries({ queryKey: incidentKeys.detail(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.timelineAll(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.feeds() });
    },
  });
}
