import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, authTokenStore } from "../lib/api";
import { router } from "../routes/Router";

export interface User {
  id: string;
  email: string;
  name: string;
}

export const authKeys = {
  me: ["auth", "me"] as const,
};

// 1. GET Current User (Also silently bootstraps access token via 401 refresh on page reload!
export function useCurrentUser() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: ({ signal }) =>
      api.get<User>("/auth/me", { signal }).then((res) => res.data),
    staleTime: 1000 * 60 * 5, // Keep user profile fresh for 5 mins
  });
}

// 2. POST Login
export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (credentials: { email: string; password: string }) =>
      api
        .post<{ accessToken: string; user: User }>("/auth/login", credentials)
        .then((res) => res.data),
    onSuccess: (data) => {
      authTokenStore.set(data.accessToken); // Store short-lived token in memory
      qc.setQueryData(authKeys.me, data.user); // Seed current user cache immediately
      router.navigate("/dashboard");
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
      authTokenStore.clear();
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
      authTokenStore.clear();
      qc.clear(); // Wipe all cached data for security
      router.navigate("/login", { replace: true });
    },
  });
}
