import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, authTokenStore, extractAccessToken, getValidToken } from "../lib/api";
import { router } from "../routes/Router";
import { decodeAccessToken } from "./jwt";

export type userRole = "ENGINEER" | "TEAM_LEAD" | "ADMIN";

export interface User {
  userId: string;
  email: string;
  role: userRole;
  teamId?: string;
  sessionId: string;
}

export const authKeys = {
  me: ["auth", "me"] as const,
};

// 1. GET Current User (Also silently bootstraps access token via 401 refresh on page reload!
export function useCurrentUser() {
  return useQuery<User | null>({
    queryKey: authKeys.me,
    queryFn: async () => {
      const token = await getValidToken();
      const claims = decodeAccessToken(token);
      if (!claims) return null;

      return {
        userId: claims.userId,
        email: claims.email,
        role: claims.role,
        ...(claims.teamId ? { teamId: claims.teamId } : {}),
        sessionId: claims.sessionId,
      };
    },
    staleTime: 1000 * 60 * 5, // Keep user profile fresh for 5 mins
    refetchOnWindowFocus: false,
  });
}

// 2. POST Login
export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
      mutationFn: async (credentials: { email: string; password: string }) => {
          const res = await api.post("/auth/login", credentials);
          const token = extractAccessToken(res);
          if (!token) throw new Error("Access token missing from login response");

          authTokenStore.set(token);
          const claims = decodeAccessToken(token);
          if (!claims) throw new Error("Invalid access token payload");

          const user: User = {
              userId: claims.userId,
              email: claims.email,
              role: claims.role,
              ...(claims.teamId ? { teamId: claims.teamId } : {}),
              sessionId: claims.sessionId,
          };
          return user;
    },
    onSuccess: (user) => {
      qc.setQueryData(authKeys.me, user); // Seed current user cache immediately
    },
  });
}

// 3. POST Logout
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/auth/logout"),
    onSettled: () => {
      // Runs whether server call succeeds or fails
      authTokenStore.clear(true);
      qc.clear(); // Wipe all cached data for security
      router.navigate("/login", { replace: true });
    },
  });
}

// 4. POST Logout-all
export function useLogoutAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/auth/logout-all"),
    onSettled: () => {
      // Runs whether server call succeeds or fails
      authTokenStore.clear(true);
      qc.clear(); // Wipe all cached data for security
      router.navigate("/login", { replace: true });
    },
  });
}
