import { useQuery } from "@tanstack/react-query";
import { incidentsDefaultRefetchInterval } from "../config/constants";
import { api } from "../lib/api";

export type NotificationCircuitStatus = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface NotificationCircuitSnapshot {
  status: NotificationCircuitStatus;
  openedAt: string | null;
  openUntil: string | null;
  reason: string | null;
  consecutiveTrips: number;
  recentFailures: number;
}

export const systemKeys = {
  all: ["system"] as const,
  notificationCircuit: () => [...systemKeys.all, "notification-circuit"] as const,
};

/** Reads the live Valkey-backed email circuit breaker status (ADMIN only). */
export function useNotificationCircuitStatus() {
  return useQuery({
    queryKey: systemKeys.notificationCircuit(),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: NotificationCircuitSnapshot }>(
        "/system/notifications/circuit",
        { signal },
      );
      return res.data.data;
    },
    refetchInterval: incidentsDefaultRefetchInterval,
    refetchIntervalInBackground: false,
    retry: false,
  });
}
