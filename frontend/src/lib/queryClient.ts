import { QueryClient, QueryCache, MutationCache } from "@tanstack/react-query";
import { ApiClientError } from "./api";
import axios from "axios";

// Tell Typescript that 'error' in useQuery / useMutation is ApiError by default
declare module '@tanstack/react-query' {
    interface Register {
        defaultError: ApiClientError;
    }
};

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 409, 422]);

export const queryClient = new QueryClient({
    queryCache: new QueryCache({
        onError: (error, query) => {
            // Optional: Show toast only when a background refetch fails while stale data is on screen
            if (query.state.data !== undefined && error.status != 401) {
                console.warn(`Background sync failed: ${error.message}`);
            }
        }
    }),
    mutationCache: new MutationCache({
        onError: (error) => {
            // Global fallback toast if a mutation doesn't define its own onError
            if (error.status !== 401) {
                console.error(`Action failed: ${error.message}`);
            }
        },
    }),
    defaultOptions: {
        queries: {
            staleTime: 1000 * 30, // 30 seconds fresh
            gcTime: 1000 * 60 * 5, // Keep inactive ache in RAM for 5 minutes
            refetchOnWindowFocus: true,
            retry: (failureCount, error) => {
                // Never retry canceled requests or client errors (401, 403, 404, validation)
                if (axios.isCancel(error)) return false;
                if (error instanceof ApiClientError && NON_RETRYABLE_STATUSES.has(error.status)) {
                    return false;
                }
                return (failureCount < 2); // Retry transient 5xx / Network blips up to 2 times
            }
        },
        mutations: {
            retry: false, // Never auto-retry POST/PATCH/DELETE to avoid duplicate writes
        }
    }
});