import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  AlertDetailResponse,
  CommentResponse,
  Incident,
  IncidentComment,
  IncidentDetailResponse,
  IncidentFeedPage,
  ListIncidentsQuery,
  TimelinePage,
  UpdateIncident,
} from "./incidents.types";
import {
  incidentsDefaultGcTime,
  incidentsDefaultRefetchInterval,
  incidentsDefaultStaleTime,
} from "../config/constants";
import { api } from "../lib/api";

export type IncidentFeedFilters = Omit<ListIncidentsQuery, "cursor">;
export type UpdateIncidentHook = Omit<UpdateIncident, "comment">;

export const incidentKeys = {
  all: ["incidents"] as const,
  feeds: () => [...incidentKeys.all, "feed"] as const,
  feed: (filters: IncidentFeedFilters) =>
    [...incidentKeys.feeds(), filters] as const,
  details: () => [...incidentKeys.all, "details"] as const,
  detail: (id: string) => [...incidentKeys.details(), id] as const,
  timelineAll: (id: string) => [...incidentKeys.detail(id), "timeline"] as const,
  timeline: (id: string, limit: number, offset: number) =>
    [...incidentKeys.timelineAll(id), { limit, offset }] as const,
  alertDetail: (incidentId: string, alertId: string) =>
    [...incidentKeys.detail(incidentId), "alerts", alertId] as const,
};

function toCsv(value?: string | string[]): string | undefined {
  if (!value) return undefined;
  if (Array.isArray(value)) {
    return value.length > 0 ? value.join(",") : undefined;
  }
  return value.trim() || undefined;
}

function serializedFilters(filters: IncidentFeedFilters) {
  return {
    ...filters,
    status: toCsv(filters.status),
    severity: toCsv(filters.severity),
  };
}

export function useIncidentsFeed(
  filters: IncidentFeedFilters = {},
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: incidentKeys.feed(filters),
    queryFn: async ({ pageParam, signal }): Promise<IncidentFeedPage> => {
      const res = await api.get<IncidentFeedPage>("/incidents", {
        params: {
          ...serializedFilters(filters),
          cursor: pageParam ?? undefined,
        },
        signal,
      });
      return res.data;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: incidentsDefaultStaleTime,
    gcTime: incidentsDefaultGcTime,
    refetchInterval: enabled ? incidentsDefaultRefetchInterval : false,
    maxPages: 5,
    enabled,
  });
}

export function useIncidentDetail(incidentId: string | undefined) {
  return useQuery({
    queryKey: incidentKeys.detail(incidentId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: IncidentDetailResponse }>(
        `/incidents/${incidentId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(incidentId),
    refetchInterval: (query) =>
      query.state.data?.status === "CLOSED"
        ? false
        : incidentsDefaultRefetchInterval,
  });
}

export function useIncidentTimeline(
  incidentId: string | undefined,
  limit = 20,
  offset = 0,
  poll = true,
) {
  return useQuery({
    queryKey: incidentKeys.timeline(incidentId ?? "", limit, offset),
    queryFn: async ({ signal }) => {
      const res = await api.get<TimelinePage>(
        `/incidents/${incidentId}/timeline`,
        {
          params: { limit, offset },
          signal,
        },
      );
      return res.data;
    },
    enabled: Boolean(incidentId),
    refetchInterval: poll ? incidentsDefaultRefetchInterval : false,
    placeholderData: keepPreviousData,
  });
}

/** I12: Fetch one alert including verbatim originalPayload. */
export function useAlertDetail(
  incidentId: string | undefined,
  alertId: string | undefined,
) {
  return useQuery({
    queryKey: incidentKeys.alertDetail(incidentId ?? "", alertId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: AlertDetailResponse }>(
        `/incidents/${incidentId}/alerts/${alertId}`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(incidentId && alertId),
  });
}

export function useUpdateIncident(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateIncidentHook) => {
      const res = await api.patch<{ data: Incident }>(
        `/incidents/${incidentId}`,
        payload,
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: incidentKeys.detail(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.timelineAll(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.feeds() });
    },
    onError: (err) => {
      if (err.status === 409) {
        qc.invalidateQueries({ queryKey: incidentKeys.detail(incidentId) });
        qc.invalidateQueries({ queryKey: incidentKeys.timelineAll(incidentId) });
      }
    },
  });
}

export function useAddIncidentComment(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (comment: IncidentComment) => {
      const res = await api.patch<{ data: CommentResponse }>(
        `/incidents/${incidentId}`,
        { comment },
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: incidentKeys.detail(incidentId) });
      qc.invalidateQueries({ queryKey: incidentKeys.timelineAll(incidentId) });
    },
  });
}
